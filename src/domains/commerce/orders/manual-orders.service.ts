import { LineTax, quoteLineTaxes } from './quote-line-taxes';
import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, desc, eq, inArray, ne, sql } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db as DbType } from 'src/infrastructure/drizzle/types/drizzle';
import { CacheService } from 'src/infrastructure/cache/cache.service';
import { AuditLogService } from 'src/infrastructure/audit/audit-log.service';
import { User } from 'src/domains/iam/types/user.type';
import {
  companySubscriptions,
  customers,
  inventoryItems,
  inventoryLocations,
  inventoryReservations,
  invoiceLines,
  invoices,
  orderCustomItems,
  orderEvents,
  orderItems,
  orders,
  orderSeries,
  payments,
  products,
  productVariants,
  subscriptionPlans,
} from 'src/infrastructure/drizzle/schema';
import {
  InventoryStockService,
  sumQtyByVariant,
} from '../inventory/services/inventory-stock.service';
import { InventoryAvailabilityService } from '../inventory/services/inventory-availability.service';
import { CreateManualOrderInput } from './input/create-manual-order.type';
import { AddManualOrderItemInput } from './input/add-manual-order-item.type';
import { AddManualOrderServiceItemInput } from './input/add-manual-order-service-item.type';
import { UpdateManualOrderItemInput } from './input/update-manual-order-item.type';
import { InvoiceService } from 'src/domains/finance/invoice/invoice.service';
import { InvoiceTotalsService } from 'src/domains/finance/invoice/invoice-totals.service';
import { hasMoneyOnIt } from 'src/domains/finance/invoice/has-money-on-it';
import { effectiveFulfillmentModel } from './fulfillment-model';
import {
  assertOrderTotalsEditable,
  isFinishedOrder,
} from './order-status-rules';
import {
  isInvoicingEnabled,
  INVOICING_ENABLED_SETTING_KEY,
} from 'src/domains/finance/invoice/invoicing-enabled';
import { CompanySettingsService } from 'src/domains/company-settings/company-settings.service';
import { normalizeOrderAddress } from './order-address';
import { BundleAvailabilityService } from 'src/domains/catalog/services/bundle-availability.service';
import { BundleComponentSelection } from 'src/domains/catalog/input/bundle-component-selection.type';
import {
  bundleSelectionKey,
  bundleSelectionsOf,
  stockLinesOf,
} from 'src/domains/catalog/utils/bundle-selections';

type TxOrDb = DbType | any;

@Injectable()
export class ManualOrdersService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DbType,
    private readonly cache: CacheService,
    private readonly audit: AuditLogService,
    private readonly stock: InventoryStockService,
    private readonly invoiceService: InvoiceService,
    private readonly companySettings: CompanySettingsService,
    private readonly invoiceTotals: InvoiceTotalsService,
    private readonly bundles: BundleAvailabilityService,
    private readonly availability: InventoryAvailabilityService,
  ) {}

  /** Whether new orders get an invoice — the Invoicing plugin, which
   * Enterprise always has on. */
  async isInvoicingEnabled(companyId: string): Promise<boolean> {
    return this.companySettings.isPluginEnabled(companyId, 'invoicing');
  }

  // Counters are seeded per store, at store-creation time (see
  // StoresService.createStore / SetupService) — a company has no stores
  // yet at company-creation time, so nothing to seed here anymore.

  // Allocate atomically on every order, scoped per store — each store
  // gets its own ORD-000001, 000002, ... sequence via order_series,
  // instead of every store in a company sharing one counter.
  private async allocateOrderNumberInTx(
    tx: TxOrDb,
    companyId: string,
    storeId: string,
  ) {
    const [existing] = await tx
      .select()
      .from(orderSeries)
      .where(
        and(
          eq(orderSeries.companyId, companyId),
          eq(orderSeries.storeId, storeId),
          eq(orderSeries.name, 'Default'),
        ),
      )
      .for('update')
      .execute();

    if (!existing) {
      await tx
        .insert(orderSeries)
        .values({
          companyId,
          storeId,
          name: 'Default',
          prefix: 'ORD-',
          nextNumber: 2, // next call gets 2
          updatedAt: new Date(),
        })
        .execute();
      return 1; // first order for this store gets 1
    }

    const toUse = existing.nextNumber; // ← use what's stored

    await tx
      .update(orderSeries)
      .set({
        nextNumber: toUse + 1, // ← increment for next caller
        updatedAt: new Date(),
      })
      .where(eq(orderSeries.id, existing.id))
      .execute();

    return toUse; // ← return the incremented value
  }

  // ✅ UPDATED createManualOrder() (only changed orderNumber part)
  async createManualOrder(
    companyId: string,
    input: CreateManualOrderInput,
    actor?: User,
    ip?: string,
    ctx?: { tx?: TxOrDb },
  ) {
    const outerTx = ctx?.tx;

    const run = async (tx: TxOrDb) => {
      if (!input.originInventoryLocationId) {
        throw new BadRequestException('originInventoryLocationId is required');
      }

      if (!input.currency) {
        throw new BadRequestException('currency is required');
      }

      if (!input.storeId) {
        throw new BadRequestException('storeId is required');
      }
      const storeId = input.storeId;

      // ✅ skip already-used numbers in case counter is stale
      let orderNo: string;
      let attempts = 0;
      while (true) {
        const nextNo = await this.allocateOrderNumberInTx(
          tx,
          companyId,
          storeId,
        );
        orderNo = `ORD-${String(nextNo).padStart(6, '0')}`;

        // Order numbers only need to be unique per store now, not
        // company-wide — two stores can both have an ORD-000001.
        const [exists] = await tx
          .select({ id: orders.id })
          .from(orders)
          .where(
            and(
              eq(orders.companyId, companyId),
              eq(orders.storeId, storeId),
              eq(orders.orderNumber, orderNo),
            ),
          )
          .limit(1)
          .execute();

        if (!exists) break;

        console.warn(`Order number ${orderNo} already exists, skipping...`);
        attempts++;
        if (attempts > 10) {
          throw new BadRequestException(
            'Unable to allocate unique order number after 10 attempts',
          );
        }
      }

      const isFromQuote = !!input.quoteRequestId;

      // Only Enterprise picks the fulfilment model; everyone else is stock first.
      const [sub] = await tx
        .select({ planName: subscriptionPlans.name })
        .from(companySubscriptions)
        .innerJoin(
          subscriptionPlans,
          eq(companySubscriptions.planId, subscriptionPlans.id),
        )
        .where(eq(companySubscriptions.companyId, companyId))
        .limit(1)
        .execute();
      // Quote conversions follow the same rule as any manual order.
      const fulfillmentModel = effectiveFulfillmentModel(
        sub?.planName,
        input.fulfillmentModel,
      );

      // Store addresses in the shape the order page writes when a customer is
      // attached there, with the customer's email and phone filled in.
      const [contact] =
        input.customerId && (input.shippingAddress || input.billingAddress)
          ? await tx
              .select({
                billingEmail: customers.billingEmail,
                phone: customers.phone,
              })
              .from(customers)
              .where(
                and(
                  eq(customers.companyId, companyId),
                  eq(customers.id, input.customerId),
                ),
              )
              .limit(1)
              .execute()
          : [];

      const [created] = await tx
        .insert(orders)
        .values({
          companyId,
          orderNumber: orderNo,
          status: 'draft',
          channel: input.channel ?? 'manual',
          soldAtTill: input.channel === 'pos',
          currency: input.currency,
          storeId,
          customerId: input.customerId ?? null,
          deliveryMethodType: initialDeliveryMethod(
            input.channel ?? 'manual',
            isFromQuote,
            !!input.shippingAddress,
          ),
          shippingAddress: normalizeOrderAddress(
            input.shippingAddress,
            contact ?? null,
          ),
          billingAddress: normalizeOrderAddress(
            input.billingAddress,
            contact ?? null,
          ),
          originInventoryLocationId: input.originInventoryLocationId,
          fulfillmentModel,
          ...(isFromQuote
            ? {
                quoteRequestId: input.quoteRequestId ?? null,
                sourceType: 'quote',
                zohoOrganizationId: input.zohoOrganizationId ?? null,
                zohoContactId: input.zohoContactId ?? null,
                zohoEstimateId: input.zohoEstimateId ?? null,
                zohoEstimateNumber: input.zohoEstimateNumber ?? null,
                zohoEstimateStatus: input.zohoEstimateStatus ?? null,
              }
            : {}),
          subtotal: '0.00',
          discountTotal: '0.00',
          taxTotal: '0.00',
          shippingTotal: '0.00',
          total: '0.00',
          createdAt: new Date(),
          updatedAt: new Date(),
        } as any)
        .returning()
        .execute();

      await tx.insert(orderEvents).values({
        companyId,
        orderId: created.id,
        type: isFromQuote ? 'created_from_quote' : 'created_manual',
        fromStatus: null,
        toStatus: created.status,
        actorUserId: actor?.id ?? null,
        ipAddress: ip ?? null,
        message: isFromQuote
          ? 'Order created from quote'
          : 'Manual order created',
      });

      if (actor?.id) {
        await this.audit.logAction({
          action: 'create',
          entity: 'order',
          entityId: created.id,
          userId: actor.id,
          details: isFromQuote
            ? 'Created order from quote'
            : 'Created manual order',
          ipAddress: ip,
          changes: {
            companyId,
            orderId: created.id,
            channel: created.channel,
            status: created.status,
            currency: created.currency,
            orderNumber: created.orderNumber,
            quoteRequestId: isFromQuote ? (input.quoteRequestId ?? null) : null,
            sourceType: isFromQuote ? 'quote' : null,
          },
        });
      }

      // Items picked on the create page go in with the order, in the same
      // transaction, so a failure never leaves a half-built order. Stock
      // First orders reserve each product's stock here, as adding it on
      // the order page does; a shortfall names the product.
      for (const item of input.items ?? []) {
        try {
          await this.addItem(
            companyId,
            {
              orderId: created.id,
              variantId: item.variantId,
              quantity: item.quantity,
              unitPrice: item.unitPrice ?? undefined,
            },
            false,
            actor,
            ip,
            { tx },
          );
        } catch (err) {
          if (!(err instanceof BadRequestException)) throw err;
          const label = await this.variantLabelInTx(
            tx,
            companyId,
            item.variantId,
          );
          throw new BadRequestException(
            label ? `${label}: ${err.message}` : err.message,
          );
        }
      }
      for (const item of input.customItems ?? []) {
        await this.addCustomItem(
          companyId,
          {
            orderId: created.id,
            storeId,
            name: item.name,
            quantity: item.quantity,
            unitPrice: item.unitPrice,
            note: item.note ?? null,
            currency: input.currency,
          },
          actor,
          ip,
          { tx },
        );
      }

      // 👇 only flip to pending_payment — invoice sync happens after items are added
      if (input.skipDraft) {
        await this.submitForPayment(companyId, created.id, actor, ip, {
          tx,
          skipInvoice: true, // defer invoice until items exist
        });
      }

      return created;
    };

    const result = outerTx
      ? await run(outerTx)
      : await this.db.transaction(run);

    await this.cache.bumpCompanyVersion(companyId);
    return result;
  }

  /** "Product - Variant" for error messages, or null if not found. */
  private async variantLabelInTx(
    tx: TxOrDb,
    companyId: string,
    variantId: string,
  ): Promise<string | null> {
    const [row] = await tx
      .select({ product: products.name, variant: productVariants.title })
      .from(productVariants)
      .leftJoin(products, eq(products.id, productVariants.productId))
      .where(
        and(
          eq(productVariants.companyId, companyId),
          eq(productVariants.id, variantId),
        ),
      )
      .limit(1)
      .execute();
    if (!row) return null;
    const variant = row.variant === 'Default Title' ? null : row.variant;
    return [row.product, variant].filter(Boolean).join(' - ') || null;
  }

  async applyDiscount(
    companyId: string,
    orderId: string,
    discount: { type: 'flat' | 'percent'; value: number },
    actor?: User,
    ip?: string,
    ctx?: { tx?: TxOrDb; allowPaid?: boolean },
  ) {
    const run = async (tx: TxOrDb) => {
      const [ord] = await tx
        .select()
        .from(orders)
        .where(and(eq(orders.companyId, companyId), eq(orders.id, orderId)))
        .for('update')
        .execute();

      if (!ord) throw new NotFoundException('Order not found');
      if (this.isLockedStatus(ord.status)) {
        throw new BadRequestException(
          `Cannot apply discount to a ${ord.status} order`,
        );
      }
      // A paid order's discount changes only through OrderEditsService:
      // what comes off goes on store credit, what goes back on is owed.
      if (!(ctx?.allowPaid && ord.status === 'paid')) {
        assertOrderTotalsEditable(ord.status);
      }

      const subtotal = Number(ord.subtotal ?? 0);

      const discountAmount =
        discount.type === 'percent'
          ? subtotal * (discount.value / 100)
          : discount.value;

      if (discountAmount < 0)
        throw new BadRequestException('Discount cannot be negative');
      if (discountAmount > subtotal)
        throw new BadRequestException('Discount cannot exceed subtotal');

      const discountMinor = Math.round(discountAmount * 100);

      await tx
        .update(orders)
        .set({
          discountTotal: discountAmount.toFixed(2) as any,
          discountTotalMinor: discountMinor as any,
          updatedAt: new Date(),
        })
        .where(and(eq(orders.companyId, companyId), eq(orders.id, orderId)))
        .execute();

      await tx.insert(orderEvents).values({
        companyId,
        orderId,
        type: 'discount_applied',
        actorUserId: actor?.id ?? null,
        ipAddress: ip ?? null,
        message: `Discount applied: ${discount.type === 'percent' ? `${discount.value}%` : `₦${discountAmount}`}`,
      });

      await this.recalculateTotalsInTx(tx, companyId, orderId);

      const [updated] = await tx
        .select()
        .from(orders)
        .where(and(eq(orders.companyId, companyId), eq(orders.id, orderId)))
        .execute();

      return updated;
    };

    const result = ctx?.tx ? await run(ctx.tx) : await this.db.transaction(run);
    await this.cache.bumpCompanyVersion(companyId);
    return result;
  }

  async removeDiscount(
    companyId: string,
    orderId: string,
    actor?: User,
    ip?: string,
    ctx?: { tx?: TxOrDb; allowPaid?: boolean },
  ) {
    const run = async (tx: TxOrDb) => {
      const [ord] = await tx
        .select()
        .from(orders)
        .where(and(eq(orders.companyId, companyId), eq(orders.id, orderId)))
        .for('update')
        .execute();

      if (!ord) throw new NotFoundException('Order not found');
      if (this.isLockedStatus(ord.status)) {
        throw new BadRequestException(`Cannot modify a ${ord.status} order`);
      }
      // Paid: through OrderEditsService, which has it owe the difference.
      if (!(ctx?.allowPaid && ord.status === 'paid')) {
        assertOrderTotalsEditable(ord.status);
      }

      await tx
        .update(orders)
        .set({
          discountTotal: '0.00' as any,
          discountTotalMinor: 0 as any,
          updatedAt: new Date(),
        })
        .where(and(eq(orders.companyId, companyId), eq(orders.id, orderId)))
        .execute();

      await tx.insert(orderEvents).values({
        companyId,
        orderId,
        type: 'discount_removed',
        actorUserId: actor?.id ?? null,
        ipAddress: ip ?? null,
        message: 'Discount removed',
      });

      await this.recalculateTotalsInTx(tx, companyId, orderId);

      const [updated] = await tx
        .select()
        .from(orders)
        .where(and(eq(orders.companyId, companyId), eq(orders.id, orderId)))
        .execute();

      return updated;
    };

    const result = ctx?.tx ? await run(ctx.tx) : await this.db.transaction(run);
    await this.cache.bumpCompanyVersion(companyId);
    return result;
  }

  /**
   * Change which inventory location fulfils an order. Blocked once the
   * order is fulfilled/cancelled/refunded — at that point `available`
   * stock has already moved at the old location and there's no transfer
   * path back. Also blocked while `awaiting_dispatch`: a dispatch request
   * is pending confirmation at the current location, and swapping the
   * location out from under it would desync the dispatch record from
   * where goods are actually being picked. For stock_first orders with
   * existing reservations, the old location's reservations are released
   * and re-reserved at the new location inside the same transaction, so
   * this can fail with insufficient stock if the new location can't
   * cover the order.
   */
  async changeOriginLocation(
    companyId: string,
    orderId: string,
    newLocationId: string,
    actor?: User,
    ip?: string,
  ) {
    const result = await this.db.transaction(async (tx) => {
      const [ord] = await tx
        .select()
        .from(orders)
        .where(and(eq(orders.companyId, companyId), eq(orders.id, orderId)))
        .for('update')
        .execute();

      if (!ord) throw new NotFoundException('Order not found');
      if (this.isLockedStatus(ord.status)) {
        throw new BadRequestException(
          `Cannot change fulfillment location on a ${ord.status} order`,
        );
      }
      if (ord.status === 'awaiting_dispatch') {
        throw new BadRequestException(
          'Cannot change fulfillment location while dispatch is pending confirmation',
        );
      }

      const previousLocationId = ord.originInventoryLocationId;
      if (previousLocationId === newLocationId) return ord;

      // A Payment First order someone has held stock for moves its hold
      // too, as much as the new location has (it was taken without stock).
      const movesHold =
        ord.fulfillmentModel === 'payment_first' &&
        (await this.stock.hasActiveReservationsInTx(tx, companyId, orderId));
      if (movesHold) {
        await this.stock.syncOrderHoldToLinesInTx(
          tx,
          companyId,
          orderId,
          newLocationId,
          `Held stock for order ${ord.orderNumber} (location change)`,
        );
      }

      if (ord.fulfillmentModel === 'stock_first') {
        const items = await tx
          .select({
            variantId: orderItems.variantId,
            quantity: orderItems.quantity,
            metadata: orderItems.metadata,
          })
          .from(orderItems)
          .where(
            and(
              eq(orderItems.companyId, companyId),
              eq(orderItems.orderId, orderId),
            ),
          )
          .execute();

        await this.stock.releaseOrderReservationsInTx(tx, companyId, orderId);

        // The new location holds what it has; the rest is held at the
        // store's other online locations, to be brought there, as checkout
        // does for an online order.
        const plan = await this.availability.planHoldsAt(
          companyId,
          ord.storeId,
          newLocationId,
          [...sumQtyByVariant(items)].map(([variantId, quantity]) => ({
            variantId,
            quantity,
          })),
          tx,
        );
        if (plan.short.length) {
          throw new BadRequestException(
            'There isn’t enough stock across your locations for this order.',
          );
        }
        for (const hold of plan.holds) {
          await this.stock.reserveForOrderInTx(
            tx,
            companyId,
            orderId,
            hold.locationId,
            hold.variantId,
            hold.quantity,
            `Reserved stock for order ${ord.orderNumber} (location change)`,
          );
        }
      }

      await tx
        .update(orders)
        .set({
          originInventoryLocationId: newLocationId,
          updatedAt: new Date(),
        })
        .where(and(eq(orders.companyId, companyId), eq(orders.id, orderId)))
        .execute();

      await tx.insert(orderEvents).values({
        companyId,
        orderId,
        type: 'origin_location_changed',
        actorUserId: actor?.id ?? null,
        ipAddress: ip ?? null,
        message: `Fulfillment location changed`,
      });

      const [updated] = await tx
        .select()
        .from(orders)
        .where(and(eq(orders.companyId, companyId), eq(orders.id, orderId)))
        .execute();

      return updated;
    });

    await this.cache.bumpCompanyVersion(companyId);
    return result;
  }

  /** The order's fulfilment location, for checking who may act there. */
  async originLocationOf(
    companyId: string,
    orderId: string,
  ): Promise<string | null> {
    const [ord] = await this.db
      .select({ origin: orders.originInventoryLocationId })
      .from(orders)
      .where(and(eq(orders.companyId, companyId), eq(orders.id, orderId)))
      .execute();
    if (!ord) throw new NotFoundException('Order not found');
    return ord.origin ?? null;
  }

  /**
   * Holds a Payment First order's stock at its location (the order page's
   * Hold stock, or the till's tick box when taking payment). What isn't
   * in stock comes back by item name so the person can restock or move it.
   */
  async holdStock(
    companyId: string,
    orderId: string,
    actor?: User,
    ip?: string,
    ctx?: { tx?: TxOrDb },
  ) {
    const run = async (tx: TxOrDb) => {
      const res = await this.stock.holdOrderStockInTx(
        tx as any,
        companyId,
        orderId,
        actor?.id ?? null,
      );
      const names = new Map<string, string>();
      if (res.shortfalls.length) {
        const lines = await tx
          .select({ variantId: orderItems.variantId, name: orderItems.name })
          .from(orderItems)
          .where(
            and(
              eq(orderItems.companyId, companyId),
              eq(orderItems.orderId, orderId),
            ),
          )
          .execute();
        for (const l of lines) if (l.variantId) names.set(l.variantId, l.name);
      }
      return {
        held: true,
        shortfalls: res.shortfalls.map((sf) => ({
          ...sf,
          name: names.get(sf.variantId) ?? null,
        })),
      };
    };

    const result = ctx?.tx ? await run(ctx.tx) : await this.db.transaction(run);
    if (!ctx?.tx) await this.cache.bumpCompanyVersion(companyId);

    if (actor?.id) {
      await this.audit.logAction({
        action: 'update',
        entity: 'order',
        entityId: orderId,
        userId: actor.id,
        details: 'Held stock for order',
        ipAddress: ip,
        changes: { companyId, orderId, shortfalls: result.shortfalls },
      });
    }
    return result;
  }

  /** Lets go of a Payment First order's held stock. */
  async releaseStock(
    companyId: string,
    orderId: string,
    actor?: User,
    ip?: string,
  ) {
    await this.db.transaction((tx) =>
      this.stock.releaseOrderStockInTx(
        tx as any,
        companyId,
        orderId,
        actor?.id ?? null,
      ),
    );
    await this.cache.bumpCompanyVersion(companyId);

    if (actor?.id) {
      await this.audit.logAction({
        action: 'update',
        entity: 'order',
        entityId: orderId,
        userId: actor.id,
        details: 'Released held stock for order',
        ipAddress: ip,
        changes: { companyId, orderId },
      });
    }
    return { held: false };
  }

  /**
   * Add item to manual order:
   * - validates order is editable (draft or pending_payment)
   * - validates variant belongs to company
   * - reserves inventory
   * - inserts order_items row
   * - recalculates totals
   */

  // ✅ Full updated addItem() with:
  // - Correct name composition: "Product Name - Variant Title"
  // - Price resolution: uses input.unitPrice ONLY if > 0, otherwise uses salePrice (>0) else regularPrice (>0)
  // - Debug log showing which fields are present + what price got chosen

  async addItem(
    companyId: string,
    input: AddManualOrderItemInput,
    isQuoteDerived?: boolean,
    actor?: User,
    ip?: string,
    ctx?: { tx?: TxOrDb; allowPaid?: boolean },
  ) {
    const outerTx = ctx?.tx;

    const run = async (tx: TxOrDb) => {
      const [ord] = await tx
        .select()
        .from(orders)
        .where(
          and(eq(orders.companyId, companyId), eq(orders.id, input.orderId)),
        )
        .for('update')
        .execute();

      if (!ord) throw new NotFoundException('Order not found');

      if (this.isLockedStatus(ord.status)) {
        throw new BadRequestException(
          `Cannot modify items on a ${ord.status} order`,
        );
      }
      // A paid order grows only through OrderEditsService, which puts it
      // back to awaiting payment for the difference.
      if (!(ctx?.allowPaid && ord.status === 'paid')) {
        assertOrderTotalsEditable(ord.status);
      }

      const origin = (ord as any).originInventoryLocationId;
      if (!origin) {
        throw new BadRequestException(
          'Order missing originInventoryLocationId',
        );
      }

      const qty = Math.trunc(Number(input.quantity));
      if (qty <= 0) throw new BadRequestException('Quantity must be > 0');

      // ✅ Load variant + product name
      const [row] = await tx
        .select({
          variant: productVariants,
          productName: products.name,
        })
        .from(productVariants)
        .leftJoin(
          products,
          and(
            eq(products.companyId, productVariants.companyId),
            eq(products.id, productVariants.productId),
          ),
        )
        .where(
          and(
            eq(productVariants.companyId, companyId),
            eq(productVariants.id, input.variantId),
          ),
        )
        .execute();

      if (!row?.variant) throw new BadRequestException('Variant not found');

      const variant = row.variant;

      // ✅ Derive sku
      const derivedSku = input.sku ?? (variant as any).sku ?? null;

      // ✅ Name: "Product Name - Variant Title"
      const productName = row.productName ?? null;
      const variantTitle =
        (variant as any).title ??
        (variant as any).name ??
        (variant as any).variantName ??
        null;

      const composedName =
        productName && variantTitle
          ? `${productName} - ${variantTitle}`
          : (variantTitle ?? productName ?? 'Item');

      const finalName = input.name ?? composedName;

      // ✅ Price resolution
      const salePriceRaw =
        (variant as any).salePrice ??
        (variant as any).saleprice ??
        (variant as any)['sale-price'] ??
        null;

      const regularPriceRaw =
        (variant as any).regularPrice ??
        (variant as any)['regular-price'] ??
        (variant as any).regular_price ??
        (variant as any)['regular_price'] ??
        null;

      const salePrice =
        salePriceRaw != null && salePriceRaw !== ''
          ? Number(salePriceRaw)
          : null;

      const regularPrice =
        regularPriceRaw != null && regularPriceRaw !== ''
          ? Number(regularPriceRaw)
          : null;

      const derivedFromVariant =
        salePrice != null && Number.isFinite(salePrice) && salePrice > 0
          ? salePrice
          : regularPrice != null &&
              Number.isFinite(regularPrice) &&
              regularPrice > 0
            ? regularPrice
            : null;

      const inputOverride =
        input.unitPrice != null &&
        Number.isFinite(Number(input.unitPrice)) &&
        Number(input.unitPrice) > 0
          ? Number(input.unitPrice)
          : null;

      const unitPrice = inputOverride ?? derivedFromVariant;

      if (unitPrice == null) {
        throw new BadRequestException(
          'Variant has no price (salePrice/regularPrice missing or zero), and no valid unitPrice override was provided',
        );
      }
      if (!Number.isFinite(unitPrice) || unitPrice < 0) {
        throw new BadRequestException(
          'unitPrice must be a non-negative number',
        );
      }

      // ✅ Check if variant already exists on this order — merge quantity
      const [existing] = await tx
        .select()
        .from(orderItems)
        .where(
          and(
            eq(orderItems.companyId, companyId),
            eq(orderItems.orderId, input.orderId),
            eq(orderItems.variantId, input.variantId),
          ),
        )
        .limit(1)
        .execute();

      // A Payment First order with held stock keeps the hold in step with
      // its lines, as much as is in stock (it takes orders without).
      const syncHold =
        ord.fulfillmentModel === 'payment_first' &&
        (await this.stock.hasActiveReservationsInTx(
          tx,
          companyId,
          input.orderId,
        ));

      if (existing) {
        const newQty = Math.trunc(Number(existing.quantity)) + qty;
        const newLineTotal = unitPrice * newQty;

        if (ord.fulfillmentModel === 'stock_first') {
          // reserveForOrderInTx takes the variant's new TOTAL. Passing
          // only the added quantity was a no-op whenever the order
          // already held at least that many.
          const held = await this.stock.reservedQtyForOrderInTx(
            tx,
            companyId,
            input.orderId,
            origin,
            input.variantId,
          );
          await this.stock.reserveForOrderInTx(
            tx,
            companyId,
            input.orderId,
            origin,
            input.variantId,
            held + qty,
          );
        }

        await tx
          .update(orderItems)
          .set({
            quantity: newQty,
            lineTotal: newLineTotal.toFixed(2),
            updatedAt: new Date(),
          } as any)
          .where(eq(orderItems.id, existing.id))
          .execute();

        if (syncHold) {
          await this.stock.syncOrderHoldToLinesInTx(
            tx,
            companyId,
            input.orderId,
            origin,
            `Held stock for order ${ord.orderNumber}`,
          );
        }

        await tx.insert(orderEvents).values({
          companyId,
          orderId: input.orderId,
          type: 'item_updated',
          fromStatus: ord.status,
          toStatus: ord.status,
          actorUserId: actor?.id ?? null,
          ipAddress: ip ?? null,
          message: `Updated item quantity ${existing.name} to x${newQty}`,
        });

        await this.recalculateTotalsInTx(tx, companyId, input.orderId);

        if (actor?.id) {
          await this.audit.logAction({
            action: 'update',
            entity: 'order_item',
            entityId: existing.id,
            userId: actor.id,
            details: 'Merged item quantity on manual order',
            ipAddress: ip,
            changes: {
              companyId,
              orderId: input.orderId,
              itemId: existing.id,
              variantId: input.variantId,
              previousQty: Number(existing.quantity),
              addedQty: qty,
              newQty,
              unitPrice,
            },
          });
        }

        return existing;
      }

      // ✅ New variant — insert fresh row
      if (ord.fulfillmentModel === 'stock_first') {
        await this.stock.reserveForOrderInTx(
          tx,
          companyId,
          input.orderId,
          origin,
          input.variantId,
          qty,
        );
      }

      const lineTotal = unitPrice * qty;

      const [createdItem] = await tx
        .insert(orderItems)
        .values({
          companyId,
          orderId: input.orderId,
          variantId: input.variantId,
          productId: (variant as any).productId ?? null,
          sku: derivedSku,
          name: finalName,
          quantity: qty,
          unitPrice: unitPrice.toFixed(2),
          lineTotal: lineTotal.toFixed(2),
          // Snapshotted beside unitPrice, from the variant already loaded
          // above. Null when the merchant has not set a cost — the line
          // then has no margin rather than a margin of 100%.
          unitCost: (variant as any).costPrice ?? null,
          attributes: input.attributes ?? null,
          createdAt: new Date(),
        } as any)
        .returning()
        .execute();

      if (syncHold) {
        await this.stock.syncOrderHoldToLinesInTx(
          tx,
          companyId,
          input.orderId,
          origin,
          `Held stock for order ${ord.orderNumber}`,
        );
      }

      await tx.insert(orderEvents).values({
        companyId,
        orderId: input.orderId,
        type: 'item_added',
        fromStatus: ord.status,
        toStatus: ord.status,
        actorUserId: actor?.id ?? null,
        ipAddress: ip ?? null,
        message: `Added item ${createdItem.name} x${qty}`,
      });

      await this.recalculateTotalsInTx(tx, companyId, input.orderId);

      if (actor?.id) {
        await this.audit.logAction({
          action: 'create',
          entity: 'order_item',
          entityId: createdItem.id,
          userId: actor.id,
          details: 'Added item to manual order',
          ipAddress: ip,
          changes: {
            companyId,
            orderId: input.orderId,
            itemId: createdItem.id,
            variantId: input.variantId,
            quantity: qty,
            unitPrice,
            priceSource:
              inputOverride != null
                ? 'override'
                : salePrice && salePrice > 0
                  ? 'salePrice'
                  : 'regularPrice',
            salePrice,
            regularPrice,
            finalName,
            derivedSku,
          },
        });
      }

      return createdItem;
    };

    const result = outerTx
      ? await run(outerTx)
      : await this.db.transaction(run);
    await this.cache.bumpCompanyVersion(companyId);
    return result;
  }

  /**
   * Adds a bundle to a manual or till order as one line: the bundle's own
   * (placeholder) variant, priced from the picks (or `unitPrice`), with the
   * picks in metadata.bundleSelections. Stock moves on the picked variants:
   * a Stock First order reserves them here, like addItem does for a plain
   * line. A different set of picks is a separate line.
   */
  async addBundleItem(
    companyId: string,
    input: {
      orderId: string;
      bundleProductId: string;
      quantity: number;
      selections: BundleComponentSelection[];
      unitPrice?: number | null;
    },
    actor?: User,
    ip?: string,
    /** An offline till sale already happened: don't check or reserve stock. */
    opts: { skipStockCheck?: boolean } = {},
  ) {
    const qty = Math.trunc(Number(input.quantity));
    if (!(qty > 0)) throw new BadRequestException('Quantity must be > 0');

    const result = await this.db.transaction(async (tx) => {
      const [ord] = await tx
        .select()
        .from(orders)
        .where(
          and(eq(orders.companyId, companyId), eq(orders.id, input.orderId)),
        )
        .for('update')
        .execute();

      if (!ord) throw new NotFoundException('Order not found');
      if (this.isLockedStatus(ord.status)) {
        throw new BadRequestException(
          `Cannot modify items on a ${ord.status} order`,
        );
      }
      assertOrderTotalsEditable(ord.status);

      const origin = (ord as any).originInventoryLocationId;
      if (!origin) {
        throw new BadRequestException(
          'Order missing originInventoryLocationId',
        );
      }

      const [bundle] = await tx
        .select({
          id: products.id,
          name: products.name,
          productType: products.productType,
        })
        .from(products)
        .where(
          and(
            eq(products.companyId, companyId),
            eq(products.id, input.bundleProductId),
          ),
        )
        .execute();
      if (!bundle || bundle.productType !== 'bundle') {
        throw new BadRequestException('This product is not a bundle');
      }
      const [bundleVariant] = await tx
        .select({ id: productVariants.id, sku: productVariants.sku })
        .from(productVariants)
        .where(
          and(
            eq(productVariants.companyId, companyId),
            eq(productVariants.productId, bundle.id),
          ),
        )
        .limit(1)
        .execute();
      if (!bundleVariant) {
        throw new BadRequestException('Bundle has no variant configured');
      }

      const reserveNow =
        ord.fulfillmentModel === 'stock_first' && !opts.skipStockCheck;
      const picks = reserveNow
        ? await this.bundles.assertSelectionAvailable(
            companyId,
            origin,
            bundle.id,
            input.selections,
            qty,
          )
        : (
            await this.bundles.resolveSelections(
              companyId,
              bundle.id,
              input.selections,
            )
          ).selections;

      const override =
        input.unitPrice != null && Number(input.unitPrice) > 0
          ? Number(input.unitPrice)
          : null;
      const unitPrice =
        override ??
        (await this.bundles.computeSelectionPrice(
          companyId,
          bundle.id,
          input.selections,
        ));
      const described = await this.bundles.describePicks(companyId, picks);

      if (reserveNow) {
        for (const pick of picks) {
          const held = await this.stock.reservedQtyForOrderInTx(
            tx,
            companyId,
            input.orderId,
            origin,
            pick.variantId,
          );
          await this.stock.reserveForOrderInTx(
            tx,
            companyId,
            input.orderId,
            origin,
            pick.variantId,
            held + pick.quantity * qty,
          );
        }
      }

      const [createdItem] = await tx
        .insert(orderItems)
        .values({
          companyId,
          orderId: input.orderId,
          variantId: bundleVariant.id,
          productId: bundle.id,
          sku: bundleVariant.sku ?? null,
          name: bundle.name,
          quantity: qty,
          unitPrice: unitPrice.toFixed(2),
          lineTotal: (unitPrice * qty).toFixed(2),
          unitCost:
            described.unitCost != null ? described.unitCost.toFixed(2) : null,
          metadata: {
            bundleName: bundle.name,
            bundleKey: bundleSelectionKey(picks),
            bundleSelections: described.selections,
          },
          createdAt: new Date(),
        } as any)
        .returning()
        .execute();

      if (
        ord.fulfillmentModel === 'payment_first' &&
        (await this.stock.hasActiveReservationsInTx(
          tx,
          companyId,
          input.orderId,
        ))
      ) {
        await this.stock.syncOrderHoldToLinesInTx(
          tx,
          companyId,
          input.orderId,
          origin,
          `Held stock for order ${ord.orderNumber}`,
        );
      }

      await tx.insert(orderEvents).values({
        companyId,
        orderId: input.orderId,
        type: 'item_added',
        fromStatus: ord.status,
        toStatus: ord.status,
        actorUserId: actor?.id ?? null,
        ipAddress: ip ?? null,
        message: `Added bundle ${createdItem.name} x${qty}`,
      });

      await this.recalculateTotalsInTx(tx, companyId, input.orderId);
      return createdItem;
    });

    await this.cache.bumpCompanyVersion(companyId);

    if (actor?.id) {
      await this.audit.logAction({
        action: 'create',
        entity: 'order_item',
        entityId: result.id,
        userId: actor.id,
        details: 'Added bundle to order',
        ipAddress: ip,
        changes: {
          companyId,
          orderId: input.orderId,
          bundleProductId: input.bundleProductId,
          quantity: qty,
          selections: (result.metadata as any)?.bundleSelections,
        },
      });
    }

    return result;
  }

  /**
   * Add a service line item — the booking equivalent of addItem. No
   * variant/stock concerns (services never reserve inventory); the
   * appointment itself is the "thing" being sold, referenced via
   * appointmentId. Always a fresh row, never merged with an existing
   * line — each appointment is its own line item, unlike a variant which
   * can be added again to bump quantity.
   */
  async addServiceItem(
    companyId: string,
    input: AddManualOrderServiceItemInput,
    actor?: User,
    ip?: string,
    ctx?: { tx?: TxOrDb },
  ) {
    const outerTx = ctx?.tx;

    const run = async (tx: TxOrDb) => {
      const [ord] = await tx
        .select()
        .from(orders)
        .where(
          and(eq(orders.companyId, companyId), eq(orders.id, input.orderId)),
        )
        .for('update')
        .execute();

      if (!ord) throw new NotFoundException('Order not found');

      if (this.isLockedStatus(ord.status)) {
        throw new BadRequestException(
          `Cannot modify items on a ${ord.status} order`,
        );
      }
      assertOrderTotalsEditable(ord.status);

      const qty = Math.trunc(Number(input.quantity ?? 1));
      if (qty <= 0) throw new BadRequestException('Quantity must be > 0');

      const unitPrice = Number(input.unitPrice);
      if (!Number.isFinite(unitPrice) || unitPrice < 0) {
        throw new BadRequestException(
          'unitPrice must be a non-negative number',
        );
      }

      const lineTotal = unitPrice * qty;

      const [createdItem] = await tx
        .insert(orderItems)
        .values({
          companyId,
          orderId: input.orderId,
          itemType: 'service',
          serviceId: input.serviceId ?? null,
          appointmentId: input.appointmentId,
          variantId: null,
          productId: null,
          sku: null,
          name: input.name,
          quantity: qty,
          unitPrice: unitPrice.toFixed(2),
          lineTotal: lineTotal.toFixed(2),
          unitPriceMinor: this.toMinor(unitPrice),
          lineTotalMinor: this.toMinor(lineTotal),
          attributes: input.attributes ?? null,
          metadata: input.metadata ?? null,
          createdAt: new Date(),
        } as any)
        .returning()
        .execute();

      await tx.insert(orderEvents).values({
        companyId,
        orderId: input.orderId,
        type: 'item_added',
        fromStatus: ord.status,
        toStatus: ord.status,
        actorUserId: actor?.id ?? null,
        ipAddress: ip ?? null,
        message: `Added service ${createdItem.name}`,
      });

      await this.recalculateTotalsInTx(tx, companyId, input.orderId);

      if (actor?.id) {
        await this.audit.logAction({
          action: 'create',
          entity: 'order_item',
          entityId: createdItem.id,
          userId: actor.id,
          details: 'Added service item to order',
          ipAddress: ip,
          changes: {
            companyId,
            orderId: input.orderId,
            itemId: createdItem.id,
            serviceId: input.serviceId ?? null,
            appointmentId: input.appointmentId,
            unitPrice,
          },
        });
      }

      return createdItem;
    };

    const result = outerTx
      ? await run(outerTx)
      : await this.db.transaction(run);
    await this.cache.bumpCompanyVersion(companyId);
    return result;
  }

  /**
   * Update item fields (qty/price/name/attrs):
   * - adjusts reservation delta if quantity changes
   * - updates row
   * - recalculates totals
   */
  async updateItem(
    companyId: string,
    input: UpdateManualOrderItemInput,
    actor?: User,
    ip?: string,
    ctx?: { tx?: TxOrDb; allowPaid?: boolean },
  ) {
    const outerTx = ctx?.tx;

    const run = async (tx: TxOrDb) => {
      const [ord] = await tx
        .select()
        .from(orders)
        .where(
          and(eq(orders.companyId, companyId), eq(orders.id, input.orderId)),
        )
        .for('update')
        .execute();

      if (this.isLockedStatus(ord.status)) {
        throw new BadRequestException(
          `Cannot modify items on a ${ord.status} order`,
        );
      }
      // A paid order changes only through the store-credit flow
      // (OrderEditsService), which keeps what was paid.
      if (!(ctx?.allowPaid && ord.status === 'paid')) {
        assertOrderTotalsEditable(ord.status);
      }
      if (!ord) throw new NotFoundException('Order not found');
      if (!this.isEditableStatus(ord.status)) {
        throw new BadRequestException('Order is not editable');
      }

      const origin = (ord as any).originInventoryLocationId;
      if (!origin)
        throw new BadRequestException(
          'Order missing originInventoryLocationId',
        );

      const [it] = await tx
        .select()
        .from(orderItems)
        .where(
          and(
            eq(orderItems.companyId, companyId),
            eq(orderItems.orderId, input.orderId),
            eq(orderItems.id, input.itemId),
          ),
        )
        .execute();

      if (!it) throw new NotFoundException('Order item not found');
      // A bundle line's stock is its picks; change it by removing the
      // bundle and adding it again with the new quantity or picks.
      if (
        bundleSelectionsOf(it) &&
        input.quantity != null &&
        Math.trunc(Number(input.quantity)) !==
          Math.trunc(Number(it.quantity ?? 0))
      ) {
        throw new BadRequestException(
          'To change a bundle, remove it and add it again',
        );
      }

      const patch: any = {};

      // qty adjustment
      if (input.quantity !== undefined) {
        const newQty = Math.trunc(Number(input.quantity));
        if (newQty <= 0) throw new BadRequestException('Quantity must be > 0');

        const oldQty = Math.trunc(Number(it.quantity ?? 0));
        const delta = newQty - oldQty;

        if (delta !== 0) {
          if (!it.variantId) {
            throw new BadRequestException(
              'Cannot adjust stock: item has no variantId',
            );
          }

          if (ord.fulfillmentModel === 'stock_first') {
            if (delta > 0) {
              // reserveForOrderInTx takes the order's new TOTAL for the
              // variant. Passing the increase (+2) as the total made it a
              // no-op whenever the order already held more than that.
              const held = await this.stock.reservedQtyForOrderInTx(
                tx,
                companyId,
                ord.id,
                origin,
                it.variantId,
              );
              await this.stock.reserveForOrderInTx(
                tx,
                companyId,
                ord.id,
                origin,
                it.variantId,
                held + delta,
              );
            } else {
              await this.stock.releaseReservationInTx(
                tx,
                companyId,
                ord.id,
                origin,
                it.variantId,
                Math.abs(delta),
              );
            }
          }
        }

        patch.quantity = newQty;
      }

      // unit price update
      if (input.unitPrice !== undefined) {
        const unitPrice = Number(input.unitPrice);
        if (!Number.isFinite(unitPrice) || unitPrice < 0) {
          throw new BadRequestException(
            'unitPrice must be a non-negative number',
          );
        }
        patch.unitPrice = unitPrice.toFixed(2);
      }

      if (input.name !== undefined) patch.name = input.name;
      if (input.sku !== undefined) patch.sku = input.sku;
      if (input.attributes !== undefined) patch.attributes = input.attributes;

      // recompute lineTotal using effective values
      const finalQty =
        patch.quantity !== undefined
          ? Number(patch.quantity)
          : Number(it.quantity);
      const finalUnit =
        patch.unitPrice !== undefined
          ? Number(patch.unitPrice)
          : Number(it.unitPrice);

      patch.lineTotal = (finalQty * finalUnit).toFixed(2);

      await tx
        .update(orderItems)
        .set(patch)
        .where(
          and(
            eq(orderItems.companyId, companyId),
            eq(orderItems.id, input.itemId),
          ),
        )
        .execute();

      // A Payment First order with held stock keeps the hold in step.
      if (
        patch.quantity !== undefined &&
        ord.fulfillmentModel === 'payment_first' &&
        (await this.stock.hasActiveReservationsInTx(tx, companyId, ord.id))
      ) {
        await this.stock.syncOrderHoldToLinesInTx(
          tx,
          companyId,
          ord.id,
          origin,
          `Held stock for order ${ord.orderNumber}`,
        );
      }

      await tx.insert(orderEvents).values({
        companyId,
        orderId: input.orderId,
        type: 'item_updated',
        fromStatus: ord.status,
        toStatus: ord.status,
        actorUserId: actor?.id ?? null,
        ipAddress: ip ?? null,
        message: `Updated item ${it.name}`,
      });

      await this.recalculateTotalsInTx(tx, companyId, input.orderId);

      if (actor?.id) {
        await this.audit.logAction({
          action: 'update',
          entity: 'order_item',
          entityId: input.itemId,
          userId: actor.id,
          details: 'Updated manual order item',
          ipAddress: ip,
          changes: {
            companyId,
            orderId: input.orderId,
            itemId: input.itemId,
            patch,
          },
        });
      }

      return { ok: true };
    };

    const result = outerTx
      ? await run(outerTx)
      : await this.db.transaction(run);
    await this.cache.bumpCompanyVersion(companyId);
    return result;
  }

  /**
   * Remove item:
   * - releases reservation for its quantity
   * - deletes row
   * - recalculates totals
   */
  async removeItem(
    companyId: string,
    orderId: string,
    itemId: string,
    actor?: User,
    ip?: string,
    ctx?: { tx?: TxOrDb; allowPaid?: boolean },
  ) {
    const outerTx = ctx?.tx;

    const run = async (tx: TxOrDb) => {
      const [ord] = await tx
        .select()
        .from(orders)
        .where(and(eq(orders.companyId, companyId), eq(orders.id, orderId)))
        .for('update')
        .execute();

      if (this.isLockedStatus(ord.status)) {
        throw new BadRequestException(
          `Cannot modify items on a ${ord.status} order`,
        );
      }
      // A paid order changes only through the store-credit flow
      // (OrderEditsService), which keeps what was paid.
      if (!(ctx?.allowPaid && ord.status === 'paid')) {
        assertOrderTotalsEditable(ord.status);
      }
      if (!ord) throw new NotFoundException('Order not found');
      if (!this.isEditableStatus(ord.status)) {
        throw new BadRequestException('Order is not editable');
      }

      const origin = (ord as any).originInventoryLocationId;
      if (!origin)
        throw new BadRequestException(
          'Order missing originInventoryLocationId',
        );

      const [it] = await tx
        .select()
        .from(orderItems)
        .where(
          and(eq(orderItems.companyId, companyId), eq(orderItems.id, itemId)),
        )
        .execute();

      if (!it) throw new NotFoundException('Order item not found');
      if (it.orderId !== orderId)
        throw new BadRequestException('Item does not belong to order');

      // A bundle line releases the variants picked for it.
      if (ord.fulfillmentModel === 'stock_first') {
        for (const line of stockLinesOf([it])) {
          try {
            await this.stock.releaseReservationInTx(
              tx,
              companyId,
              orderId,
              origin,
              line.variantId,
              line.quantity,
            );
          } catch {
            // Nothing held to release (e.g. stock was never reserved).
          }
        }
      }

      await tx.delete(orderItems).where(eq(orderItems.id, itemId)).execute();

      // A Payment First order with held stock lets go of the removed line's.
      if (
        ord.fulfillmentModel === 'payment_first' &&
        (await this.stock.hasActiveReservationsInTx(tx, companyId, orderId))
      ) {
        await this.stock.syncOrderHoldToLinesInTx(
          tx,
          companyId,
          orderId,
          origin,
          `Held stock for order ${ord.orderNumber}`,
        );
      }

      await tx.insert(orderEvents).values({
        companyId,
        orderId,
        type: 'item_removed',
        fromStatus: ord.status,
        toStatus: ord.status,
        actorUserId: actor?.id ?? null,
        ipAddress: ip ?? null,
        message: `Removed item ${it.name}`,
      });

      await this.recalculateTotalsInTx(tx, companyId, orderId);

      if (actor?.id) {
        await this.audit.logAction({
          action: 'delete',
          entity: 'order_item',
          entityId: itemId,
          userId: actor.id,
          details: 'Removed item from manual order',
          ipAddress: ip,
          changes: { companyId, orderId, itemId },
        });
      }

      return { ok: true };
    };

    const result = outerTx
      ? await run(outerTx)
      : await this.db.transaction(run);
    await this.cache.bumpCompanyVersion(companyId);
    return result;
  }

  /**
   * Custom line items — an ad-hoc charge with no product/variant behind
   * it (e.g. a delivery fee, a one-off service). Used by both POS
   * checkout and manual orders; lives in order_custom_items, not
   * order_items, so it has no stock/variant concerns.
   */
  async addCustomItem(
    companyId: string,
    input: {
      orderId: string;
      storeId?: string;
      name: string;
      unitPrice: number;
      quantity?: number;
      note?: string | null;
      currency?: string;
    },
    actor?: User,
    ip?: string,
    ctx?: { tx?: TxOrDb; allowPaid?: boolean },
  ) {
    const outerTx = ctx?.tx;

    const run = async (tx: TxOrDb) => {
      const [ord] = await tx
        .select()
        .from(orders)
        .where(
          and(eq(orders.companyId, companyId), eq(orders.id, input.orderId)),
        )
        .for('update')
        .execute();

      if (!ord) throw new NotFoundException('Order not found');
      if (this.isLockedStatus(ord.status)) {
        throw new BadRequestException(
          `Cannot modify items on a ${ord.status} order`,
        );
      }
      // A paid order grows only through OrderEditsService, which puts it
      // back to awaiting payment for the difference.
      if (!(ctx?.allowPaid && ord.status === 'paid')) {
        assertOrderTotalsEditable(ord.status);
      }
      if (!this.isEditableStatus(ord.status)) {
        throw new BadRequestException('Order is not editable');
      }

      const name = input.name.trim();
      if (!name) throw new BadRequestException('Item name is required');

      const unitPrice = Number(input.unitPrice);
      if (!Number.isFinite(unitPrice) || unitPrice <= 0) {
        throw new BadRequestException('unitPrice must be a positive number');
      }

      const quantity = Math.trunc(Number(input.quantity ?? 1));
      if (quantity <= 0) throw new BadRequestException('Quantity must be > 0');

      const unitPriceMinor = this.toMinor(unitPrice);
      const lineTotal = unitPrice * quantity;
      const lineTotalMinor = unitPriceMinor * quantity;
      const currency = input.currency ?? (ord as any).currency ?? 'NGN';
      const storeId = input.storeId ?? (ord as any).storeId;

      const [row] = await tx
        .insert(orderCustomItems)
        .values({
          companyId,
          storeId,
          orderId: input.orderId,
          name,
          note: input.note ?? null,
          quantity,
          unitPrice: unitPrice.toFixed(2),
          unitPriceMinor,
          lineTotal: lineTotal.toFixed(2),
          lineTotalMinor,
          currency,
        } as any)
        .returning()
        .execute();

      await tx.insert(orderEvents).values({
        companyId,
        orderId: input.orderId,
        type: 'item_added',
        fromStatus: ord.status,
        toStatus: ord.status,
        actorUserId: actor?.id ?? null,
        ipAddress: ip ?? null,
        message: `Added custom item ${name}`,
      });

      await this.recalculateTotalsInTx(tx, companyId, input.orderId);

      if (actor?.id) {
        await this.audit.logAction({
          action: 'create',
          entity: 'order_custom_item',
          entityId: row.id,
          userId: actor.id,
          details: 'Added custom item to order',
          ipAddress: ip,
          changes: {
            companyId,
            orderId: input.orderId,
            name,
            unitPrice,
            quantity,
          },
        });
      }

      return row;
    };

    const result = outerTx
      ? await run(outerTx)
      : await this.db.transaction(run);
    await this.cache.bumpCompanyVersion(companyId);
    return result;
  }

  async updateCustomItem(
    companyId: string,
    input: {
      orderId: string;
      itemId: string;
      name?: string;
      unitPrice?: number;
      quantity?: number;
      note?: string | null;
    },
    actor?: User,
    ip?: string,
    ctx?: { tx?: TxOrDb; allowPaid?: boolean },
  ) {
    const outerTx = ctx?.tx;

    const run = async (tx: TxOrDb) => {
      const [ord] = await tx
        .select()
        .from(orders)
        .where(
          and(eq(orders.companyId, companyId), eq(orders.id, input.orderId)),
        )
        .for('update')
        .execute();

      if (!ord) throw new NotFoundException('Order not found');
      if (this.isLockedStatus(ord.status)) {
        throw new BadRequestException(
          `Cannot modify items on a ${ord.status} order`,
        );
      }
      // A paid order changes only through the store-credit flow
      // (OrderEditsService), which keeps what was paid.
      if (!(ctx?.allowPaid && ord.status === 'paid')) {
        assertOrderTotalsEditable(ord.status);
      }
      if (!this.isEditableStatus(ord.status)) {
        throw new BadRequestException('Order is not editable');
      }

      const [it] = await tx
        .select()
        .from(orderCustomItems)
        .where(
          and(
            eq(orderCustomItems.companyId, companyId),
            eq(orderCustomItems.id, input.itemId),
          ),
        )
        .execute();

      if (!it) throw new NotFoundException('Custom item not found');
      if (it.orderId !== input.orderId) {
        throw new BadRequestException('Item does not belong to order');
      }

      const patch: any = {};

      if (input.name !== undefined) {
        const name = input.name.trim();
        if (!name) throw new BadRequestException('Item name is required');
        patch.name = name;
      }

      if (input.unitPrice !== undefined) {
        const unitPrice = Number(input.unitPrice);
        if (!Number.isFinite(unitPrice) || unitPrice <= 0) {
          throw new BadRequestException('unitPrice must be a positive number');
        }
        patch.unitPrice = unitPrice.toFixed(2);
        patch.unitPriceMinor = this.toMinor(unitPrice);
      }

      if (input.quantity !== undefined) {
        const quantity = Math.trunc(Number(input.quantity));
        if (quantity <= 0)
          throw new BadRequestException('Quantity must be > 0');
        patch.quantity = quantity;
      }

      if (input.note !== undefined) patch.note = input.note;

      const finalUnitPrice =
        patch.unitPrice !== undefined
          ? Number(patch.unitPrice)
          : Number(it.unitPrice);
      const finalQuantity =
        patch.quantity !== undefined ? patch.quantity : it.quantity;

      patch.lineTotal = (finalUnitPrice * finalQuantity).toFixed(2);
      patch.lineTotalMinor = this.toMinor(finalUnitPrice) * finalQuantity;
      patch.updatedAt = new Date();

      await tx
        .update(orderCustomItems)
        .set(patch)
        .where(eq(orderCustomItems.id, input.itemId))
        .execute();

      await tx.insert(orderEvents).values({
        companyId,
        orderId: input.orderId,
        type: 'item_updated',
        fromStatus: ord.status,
        toStatus: ord.status,
        actorUserId: actor?.id ?? null,
        ipAddress: ip ?? null,
        message: `Updated custom item ${it.name}`,
      });

      await this.recalculateTotalsInTx(tx, companyId, input.orderId);

      if (actor?.id) {
        await this.audit.logAction({
          action: 'update',
          entity: 'order_custom_item',
          entityId: input.itemId,
          userId: actor.id,
          details: 'Updated custom item on order',
          ipAddress: ip,
          changes: {
            companyId,
            orderId: input.orderId,
            itemId: input.itemId,
            patch,
          },
        });
      }

      return { ok: true };
    };

    const result = outerTx
      ? await run(outerTx)
      : await this.db.transaction(run);
    await this.cache.bumpCompanyVersion(companyId);
    return result;
  }

  async removeCustomItem(
    companyId: string,
    orderId: string,
    itemId: string,
    actor?: User,
    ip?: string,
    ctx?: { tx?: TxOrDb; allowPaid?: boolean },
  ) {
    const outerTx = ctx?.tx;

    const run = async (tx: TxOrDb) => {
      const [ord] = await tx
        .select()
        .from(orders)
        .where(and(eq(orders.companyId, companyId), eq(orders.id, orderId)))
        .for('update')
        .execute();

      if (!ord) throw new NotFoundException('Order not found');
      if (this.isLockedStatus(ord.status)) {
        throw new BadRequestException(
          `Cannot modify items on a ${ord.status} order`,
        );
      }
      // A paid order changes only through the store-credit flow
      // (OrderEditsService), which keeps what was paid.
      if (!(ctx?.allowPaid && ord.status === 'paid')) {
        assertOrderTotalsEditable(ord.status);
      }
      if (!this.isEditableStatus(ord.status)) {
        throw new BadRequestException('Order is not editable');
      }

      const [it] = await tx
        .select()
        .from(orderCustomItems)
        .where(
          and(
            eq(orderCustomItems.companyId, companyId),
            eq(orderCustomItems.id, itemId),
          ),
        )
        .execute();

      if (!it) throw new NotFoundException('Custom item not found');
      if (it.orderId !== orderId) {
        throw new BadRequestException('Item does not belong to order');
      }

      await tx
        .delete(orderCustomItems)
        .where(eq(orderCustomItems.id, itemId))
        .execute();

      await tx.insert(orderEvents).values({
        companyId,
        orderId,
        type: 'item_removed',
        fromStatus: ord.status,
        toStatus: ord.status,
        actorUserId: actor?.id ?? null,
        ipAddress: ip ?? null,
        message: `Removed custom item ${it.name}`,
      });

      await this.recalculateTotalsInTx(tx, companyId, orderId);

      if (actor?.id) {
        await this.audit.logAction({
          action: 'delete',
          entity: 'order_custom_item',
          entityId: itemId,
          userId: actor.id,
          details: 'Removed custom item from order',
          ipAddress: ip,
          changes: { companyId, orderId, itemId },
        });
      }

      return { ok: true };
    };

    const result = outerTx
      ? await run(outerTx)
      : await this.db.transaction(run);
    await this.cache.bumpCompanyVersion(companyId);
    return result;
  }

  async checkStockAvailability(companyId: string, orderId: string) {
    const [order] = await this.db
      .select()
      .from(orders)
      .where(and(eq(orders.companyId, companyId), eq(orders.id, orderId)))
      .execute();

    if (!order) throw new NotFoundException('Order not found');

    const terminalStatuses = [
      'fulfilled',
      'completed',
      'cancelled',
      'refunded',
    ];
    if (terminalStatuses.includes(order.status as string)) {
      return {
        ready: true,
        fulfilled: true,
        fulfillmentModel: (order as any).fulfillmentModel,
        items: [],
      };
    }

    const origin = (order as any).originInventoryLocationId;
    if (!origin)
      throw new BadRequestException('Order missing originInventoryLocationId');

    const items = await this.db
      .select()
      .from(orderItems)
      .where(
        and(
          eq(orderItems.companyId, companyId),
          eq(orderItems.orderId, orderId),
        ),
      )
      .execute();

    const results = await Promise.all(
      items.map(async (item) => {
        if (!item.variantId) return null;

        const qty = Number(item.quantity ?? 0);

        const [inv] = await this.db
          .select({
            available: inventoryItems.available,
            reserved: inventoryItems.reserved,
            safetyStock: inventoryItems.safetyStock,
          })
          .from(inventoryItems)
          .where(
            and(
              eq(inventoryItems.companyId, companyId),
              eq(inventoryItems.locationId, origin),
              eq(inventoryItems.productVariantId, item.variantId),
            ),
          )
          .execute();

        // How much is already reserved specifically for THIS order
        const [existingReservation] = await this.db
          .select({ quantity: inventoryReservations.quantity })
          .from(inventoryReservations)
          .where(
            and(
              eq(inventoryReservations.companyId, companyId),
              eq(inventoryReservations.orderId, orderId),
              eq(inventoryReservations.locationId, origin),
              eq(inventoryReservations.productVariantId, item.variantId),
              eq(inventoryReservations.status, 'reserved' as any),
            ),
          )
          .limit(1)
          .execute();

        const available = Number(inv?.available ?? 0);
        const reserved = Number(inv?.reserved ?? 0);
        const safetyStock = Number(inv?.safetyStock ?? 0);
        const alreadyReservedForThisOrder = Number(
          existingReservation?.quantity ?? 0,
        );

        // Add back this order's own reservation to avoid double counting
        const sellable =
          available - reserved - safetyStock + alreadyReservedForThisOrder;

        // What's still needed beyond what's already reserved for this order
        const stillNeeded = Math.max(0, qty - alreadyReservedForThisOrder);
        const sufficient = sellable >= qty;

        // For insufficient items, find stock available at other locations in this store
        let availableElsewhere: {
          locationId: string;
          locationName: string;
          sellable: number;
        }[] = [];

        if (!sufficient) {
          const otherLocations = await this.db
            .select({
              locationId: inventoryItems.locationId,
              locationName: inventoryLocations.name,
              available: inventoryItems.available,
              reserved: inventoryItems.reserved,
              safetyStock: inventoryItems.safetyStock,
            })
            .from(inventoryItems)
            .innerJoin(
              inventoryLocations,
              eq(inventoryLocations.id, inventoryItems.locationId),
            )
            .where(
              and(
                eq(inventoryItems.companyId, companyId),
                eq(inventoryItems.storeId, order.storeId),
                eq(inventoryItems.productVariantId, item.variantId),
                eq(inventoryLocations.isActive, true),
              ),
            )
            .execute();

          availableElsewhere = otherLocations
            .filter((loc) => loc.locationId !== origin)
            .map((loc) => ({
              locationId: loc.locationId,
              locationName: loc.locationName,
              sellable: Math.max(
                0,
                Number(loc.available) -
                  Number(loc.reserved) -
                  Number(loc.safetyStock),
              ),
            }))
            .filter((loc) => loc.sellable > 0);
        }

        return {
          itemId: item.id,
          variantId: item.variantId,
          name: item.name,
          requested: qty,
          alreadyReserved: alreadyReservedForThisOrder,
          stillNeeded,
          sellable,
          sufficient,
          shortfall: stillNeeded > 0 ? stillNeeded : 0,
          availableElsewhere,
        };
      }),
    );

    const filtered = results.filter(Boolean);
    const allSufficient = filtered.every((r) => r?.sufficient);

    return {
      ready: allSufficient,
      fulfillmentModel: (order as any).fulfillmentModel,
      items: filtered,
    };
  }

  /**
   * Submit order for payment: draft -> pending_payment
   */
  async submitForPayment(
    companyId: string,
    orderId: string,
    actor?: User,
    ip?: string,
    ctx?: { tx?: TxOrDb; skipInvoice?: boolean },
  ) {
    const outerTx = ctx?.tx;

    const run = async (tx: TxOrDb) => {
      const [before] = await tx
        .select()
        .from(orders)
        .where(and(eq(orders.companyId, companyId), eq(orders.id, orderId)))
        .for('update')
        .execute();

      if (!before) throw new NotFoundException('Order not found');

      const origin = (before as any).originInventoryLocationId;
      if (!origin) {
        throw new BadRequestException(
          'Order missing originInventoryLocationId',
        );
      }

      const items = await tx
        .select()
        .from(orderItems)
        .where(
          and(
            eq(orderItems.companyId, companyId),
            eq(orderItems.orderId, orderId),
          ),
        )
        .execute();

      // only enforce items check when not deferring invoice
      if (!items.length && !ctx?.skipInvoice) {
        throw new BadRequestException('Order has no items');
      }

      await this.recalculateTotalsInTx(tx, companyId, orderId);

      const [after] = await tx
        .update(orders)
        .set({ status: 'pending_payment', updatedAt: new Date() })
        .where(and(eq(orders.companyId, companyId), eq(orders.id, orderId)))
        .returning()
        .execute();

      await tx.insert(orderEvents).values({
        companyId,
        orderId,
        type: 'submitted_for_payment',
        fromStatus: before.status,
        toStatus: after.status,
        actorUserId: actor?.id ?? null,
        ipAddress: ip ?? null,
        message: 'Order submitted for payment',
      });

      if (actor?.id) {
        await this.audit.logAction({
          action: 'update',
          entity: 'order',
          entityId: orderId,
          userId: actor.id,
          details: 'Submitted manual order for payment',
          ipAddress: ip,
          changes: {
            companyId,
            orderId,
            fromStatus: before.status,
            toStatus: after.status,
            fulfillmentModel: (before as any).fulfillmentModel,
          },
        });
      }

      // Enterprise always gets real invoicing (major module for existing
      // Enterprise clients). Every other tier is opt-in via the
      // billing.invoicing_enabled company setting — off by default, so a
      // self-serve merchant who hasn't opted in gets recordOrderPayment's
      // simpler no-invoice path instead of a silent invoice record they
      // never asked for. See isInvoicingEnabled for the single source of
      // truth this must always match (invoice.controller.ts's route
      // access isn't gated on this — it's just empty for a company with
      // no invoices, which is already correct without a 403).
      const [planRow] = await this.db
        .select({ planName: subscriptionPlans.name })
        .from(companySubscriptions)
        .innerJoin(
          subscriptionPlans,
          eq(companySubscriptions.planId, subscriptionPlans.id),
        )
        .where(eq(companySubscriptions.companyId, companyId))
        .limit(1)
        .execute();

      const invoicingSetting = await this.companySettings.getSetting(
        companyId,
        INVOICING_ENABLED_SETTING_KEY,
      );

      if (
        ctx?.skipInvoice ||
        !isInvoicingEnabled(planRow?.planName, invoicingSetting)
      ) {
        return { order: after, invoice: null };
      }

      const [existingInvoice] = await tx
        .select({ id: invoices.id })
        .from(invoices)
        .where(
          and(
            eq(invoices.companyId, companyId),
            eq(invoices.orderId, orderId),
            eq(invoices.type, 'invoice'),
            eq(invoices.status, 'draft'),
          ),
        )
        .limit(1)
        .execute();

      const invoice = existingInvoice
        ? await this.invoiceService.syncFromOrder(orderId, companyId, { tx })
        : await this.invoiceService.createDraftFromOrder(
            {
              orderId,
              storeId: (before as any).storeId ?? null,
              currency: (before as any).currency,
              type: 'invoice',
            } as any,
            companyId,
            { tx },
          );

      // Same reason as syncInvoiceAfterItems: the total above was read from the invoice before it was synced.
      await this.recalculateTotalsInTx(tx, companyId, orderId);
      const [synced] = await tx
        .select()
        .from(orders)
        .where(and(eq(orders.companyId, companyId), eq(orders.id, orderId)))
        .execute();

      return { order: synced ?? after, invoice };
    };

    const result = outerTx
      ? await run(outerTx)
      : await this.db.transaction(run);
    await this.cache.bumpCompanyVersion(companyId);
    return result;
  }

  // Called by quote.service.ts (or any caller) after items have been added
  // to sync the invoice lines correctly

  async syncInvoiceAfterItems(
    companyId: string,
    orderId: string,
    ctx?: {
      tx?: TxOrDb;
      skipPlanGate?: boolean;
      /** Who made the edit, for the invoice's history if it's re-issued. */
      actorUserId?: string;
    },
  ) {
    // POS checkout uses the invoice as its internal payment backbone on
    // every plan (skipPlanGate: true) — separate from customer-facing
    // invoicing, which is Enterprise-always / opt-in-via-setting for
    // everyone else. See isInvoicingEnabled.
    if (!ctx?.skipPlanGate) {
      const [sub] = await this.db
        .select({ planName: subscriptionPlans.name })
        .from(companySubscriptions)
        .innerJoin(
          subscriptionPlans,
          eq(companySubscriptions.planId, subscriptionPlans.id),
        )
        .where(eq(companySubscriptions.companyId, companyId))
        .limit(1)
        .execute();

      const invoicingSetting = await this.companySettings.getSetting(
        companyId,
        INVOICING_ENABLED_SETTING_KEY,
      );

      if (!isInvoicingEnabled(sub?.planName, invoicingSetting)) return null;
    }

    const tx = ctx?.tx ?? this.db;

    const [existingInvoice] = await tx
      .select({
        id: invoices.id,
        status: invoices.status,
        storeId: invoices.storeId,
        currency: invoices.currency,
        number: invoices.number,
        paidMinor: invoices.paidMinor,
      })
      .from(invoices)
      .where(
        and(
          eq(invoices.companyId, companyId),
          eq(invoices.orderId, orderId),
          eq(invoices.type, 'invoice'),
        ),
      )
      .orderBy(sql`${invoices.createdAt} DESC` as any)
      .limit(1)
      .execute();

    let invoice;

    // No invoice yet — create draft
    if (!existingInvoice) {
      const [order] = await tx
        .select()
        .from(orders)
        .where(and(eq(orders.companyId, companyId), eq(orders.id, orderId)))
        .execute();

      if (!order) throw new NotFoundException('Order not found');

      // Nothing to bill yet. Edits to an empty order (its fulfilment
      // location, discount, shipping) used to fail here with "Order has
      // no items" from createDraftFromOrder, after the edit itself had
      // already saved. The invoice is created once a line is added.
      const [line] = await tx
        .select({ id: orderItems.id })
        .from(orderItems)
        .where(
          and(
            eq(orderItems.companyId, companyId),
            eq(orderItems.orderId, orderId),
          ),
        )
        .limit(1)
        .execute();
      const [customLine] = line
        ? [line]
        : await tx
            .select({ id: orderCustomItems.id })
            .from(orderCustomItems)
            .where(
              and(
                eq(orderCustomItems.companyId, companyId),
                eq(orderCustomItems.orderId, orderId),
              ),
            )
            .limit(1)
            .execute();
      if (!line && !customLine) return null;

      invoice = await this.invoiceService.createDraftFromOrder(
        {
          orderId,
          storeId: (order as any).storeId ?? null,
          currency: (order as any).currency,
          type: 'invoice',
        } as any,
        companyId,
        { tx },
      );
    } else if (existingInvoice.status === 'draft') {
      // Draft — just sync
      invoice = await this.invoiceService.syncFromOrder(orderId, companyId, {
        tx,
      });
    } else {
      // Void or issued/paid — always use voidAndRecreateDraft
      // which handles both cases correctly without idempotency issues
      invoice = await this.invoiceService.voidAndRecreateDraft(
        companyId,
        orderId,
        { tx },
      );
    }

    if (existingInvoice && hasMoneyOnIt(existingInvoice)) {
      invoice = await this.reissueAfterEditInTx(
        tx,
        companyId,
        existingInvoice.id,
        invoice,
        ctx?.actorUserId,
      );
    }

    // The order's total is copied from its invoice, so it was one edit behind until the invoice caught up just now.
    await this.recalculateTotalsInTx(tx, companyId, orderId);
    if (!ctx?.tx) await this.cache.bumpCompanyVersion(companyId);

    return invoice;
  }

  /**
   * An invoice the customer has paid something on goes straight back out
   * after an edit, at its new total and with its payments kept: part paid
   * while it still owes, paid once it doesn't. Left as the draft the sync
   * makes it, it was missing from Money owed and the invoice reports, and
   * nothing put it back: the next edit found a draft and left it one, even
   * once the order was paid in full.
   */
  private async reissueAfterEditInTx<T>(
    tx: TxOrDb,
    companyId: string,
    invoiceId: string,
    draft: T,
    actorUserId?: string,
  ) {
    // Every line came off: there's nothing to bill, and issuing refuses it.
    const [line] = await tx
      .select({ id: invoiceLines.id })
      .from(invoiceLines)
      .where(
        and(
          eq(invoiceLines.companyId, companyId),
          eq(invoiceLines.invoiceId, invoiceId),
        ),
      )
      .limit(1)
      .execute();
    if (!line) return draft;

    return this.invoiceService.issueInvoice(
      invoiceId,
      {},
      companyId,
      actorUserId,
      { tx },
      { autoSyncZoho: false },
    );
  }

  /**
   * Brings an order's invoice up to date after its customer or addresses
   * change. An invoice that has gone out keeps its number, status, lines and
   * payments and just bills the new customer: syncInvoiceAfterItems would
   * void it and start a draft, which is for a change to what was charged.
   * A finished order never gains a new invoice from this.
   */
  async syncInvoiceCustomer(companyId: string, orderId: string) {
    const invoice = await this.latestInvoice(companyId, orderId);

    if (invoice && this.invoiceHasGoneOut(invoice.status)) {
      await this.invoiceService.rebillToOrderCustomer(companyId, invoice.id);
      await this.cache.bumpCompanyVersion(companyId);
      return;
    }

    if (invoice?.status !== 'draft') {
      const [order] = await this.db
        .select({ status: orders.status })
        .from(orders)
        .where(and(eq(orders.companyId, companyId), eq(orders.id, orderId)))
        .limit(1)
        .execute();

      if (order && isFinishedOrder(order.status)) {
        await this.cache.bumpCompanyVersion(companyId);
        return;
      }
    }

    await this.syncInvoiceAfterItems(companyId, orderId);
  }

  /**
   * Brings an order's invoice up to date after its fulfilment location
   * changes. An invoice doesn't say where the goods ship from, so one that
   * has gone out stays exactly as it is: syncInvoiceAfterItems would void it
   * and start a draft, which is for a change to what was charged.
   */
  async syncInvoiceAfterLocationChange(companyId: string, orderId: string) {
    const invoice = await this.latestInvoice(companyId, orderId);

    if (invoice && this.invoiceHasGoneOut(invoice.status)) {
      await this.cache.bumpCompanyVersion(companyId);
      return;
    }

    await this.syncInvoiceAfterItems(companyId, orderId);
  }

  private async latestInvoice(companyId: string, orderId: string) {
    const [invoice] = await this.db
      .select({ id: invoices.id, status: invoices.status })
      .from(invoices)
      .where(
        and(
          eq(invoices.companyId, companyId),
          eq(invoices.orderId, orderId),
          eq(invoices.type, 'invoice'),
        ),
      )
      .orderBy(sql`${invoices.createdAt} DESC` as any)
      .limit(1)
      .execute();

    return invoice ?? null;
  }

  // Issued, part-paid or paid: it has a number and may be with the customer.
  private invoiceHasGoneOut(status: string) {
    return status !== 'draft' && status !== 'void';
  }

  // -------------------------
  // Internal helpers
  // -------------------------

  private isEditableStatus(status: string) {
    return (
      status === 'draft' ||
      status === 'pending_payment' ||
      status === 'lay_buy' ||
      status === 'paid' ||
      status === 'awaiting_dispatch'
    );
  }

  private isLockedStatus(status: string) {
    return ['fulfilled', 'cancelled', 'refunded'].includes(status);
  }

  /**
   * Totals computation from order_items (simple: subtotal = sum(lineTotal))
   * discount/tax/shipping are 0 for now.
   */
  private async recalculateTotalsInTx(
    tx: TxOrDb,
    companyId: string,
    orderId: string,
  ) {
    const [ord] = await tx
      .select({
        shippingTotal: orders.shippingTotal,
        discountTotal: orders.discountTotal,
      })
      .from(orders)
      .where(and(eq(orders.companyId, companyId), eq(orders.id, orderId)))
      .execute();

    if (!ord) throw new NotFoundException('Order not found');

    const [{ subtotal }] = await tx
      .select({
        subtotal: sql<string>`COALESCE(SUM(${orderItems.lineTotal}), 0)::text`,
      })
      .from(orderItems)
      .where(
        and(
          eq(orderItems.companyId, companyId),
          eq(orderItems.orderId, orderId),
        ),
      )
      .execute();

    // Custom lines (POS ad-hoc charges, manual-order custom lines) live in
    // their own table — must be folded into the subtotal here too, or this
    // recalc (run on every real-item add/edit/remove) silently overwrites
    // whatever total previously accounted for them.
    const [{ customSubtotal }] = await tx
      .select({
        customSubtotal: sql<string>`COALESCE(SUM(${orderCustomItems.lineTotal}), 0)::text`,
      })
      .from(orderCustomItems)
      .where(
        and(
          eq(orderCustomItems.companyId, companyId),
          eq(orderCustomItems.orderId, orderId),
        ),
      )
      .execute();

    // Tax lives on the invoice (see POSService.applyStoreTax, which
    // writes tax_rate_bps onto invoice_lines and recalculates the
    // invoice's own totals), not computed here — this used to
    // unconditionally write taxTotal: '0.00', so a POS sale with VAT
    // applied showed the correct tax on its invoice but the order
    // itself, and everything that reads order.taxTotal/order.total
    // (the orders list, analytics, this same order's own detail page),
    // never saw it.
    //
    // The order's own total is read from invoice.totalMinor directly,
    // not re-derived as subtotal + tax - discount here — orderItems'
    // lineTotal is the cashier-entered/gross price, which for an
    // inclusive tax already has the tax baked in, so adding taxMinor on
    // top a second time double-counted it (an inclusive-tax order's
    // total came out taxMinor too high). recalculateDraftTotals on the
    // invoice already gets this right (its own subtotal is the net,
    // tax-excluded figure, correctly summed once), so this defers to
    // that instead of re-implementing the inclusive/exclusive branch a
    // second time. Defaults to the naive subtotal+shipping-discount sum
    // for an order with no invoice yet (a draft, before
    // syncInvoiceAfterItems has run) rather than assuming one exists.
    // Newest live invoice: editing a paid order voids the old one and creates a new draft.
    const [inv] = await tx
      .select({ taxMinor: invoices.taxMinor, totalMinor: invoices.totalMinor })
      .from(invoices)
      .where(
        and(
          eq(invoices.companyId, companyId),
          eq(invoices.orderId, orderId),
          eq(invoices.type, 'invoice'),
          ne(invoices.status, 'void'),
        ),
      )
      .orderBy(desc(invoices.createdAt))
      .limit(1)
      .execute();
    let taxMinor = Number(inv?.taxMinor ?? 0);

    const subtotalNum = Number(subtotal ?? '0') + Number(customSubtotal ?? '0');
    const shippingNum = Number(ord.shippingTotal ?? '0');
    const discountNum = Number(ord.discountTotal ?? '0');
    let totalMinorExact = inv
      ? Number(inv.totalMinor)
      : this.toMinor(Math.max(subtotalNum + shippingNum - discountNum, 0));

    // An order made from a quote, with no invoice to carry its tax (the
    // Invoicing plugin off): each line is taxed as the quote taxed it,
    // totalled the way an invoice is. Without this the order came to less
    // than its quote, and "submit for payment" dropped any tax set at
    // conversion.
    if (!inv) {
      const taxed = await this.quoteTaxedTotals(
        tx,
        companyId,
        orderId,
        this.toMinor(discountNum),
        this.toMinor(shippingNum),
      );
      if (taxed) {
        taxMinor = taxed.taxMinor;
        totalMinorExact = taxed.totalMinor;
      }
    }
    const taxNum = taxMinor / 100;
    const totalNum = totalMinorExact / 100;

    // Every order-creation path (checkout, manual, POS) must populate the
    // *Minor columns as real kobo — analytics queries sum these directly
    // and previously had no reliable way to tell a manual order's blank
    // (0) minor column apart from a genuinely zero-value order, causing
    // gross-sales figures to silently drop manual/WhatsApp orders whenever
    // they were summed alongside checkout orders that did populate them.
    await tx
      .update(orders)
      .set({
        subtotal: subtotalNum.toFixed(2),
        discountTotal: discountNum.toFixed(2),
        taxTotal: taxNum.toFixed(2),
        shippingTotal: (ord.shippingTotal ?? '0.00').toString(),
        total: totalNum.toFixed(2),
        subtotalMinor: this.toMinor(subtotalNum),
        discountTotalMinor: this.toMinor(discountNum),
        taxTotalMinor: taxMinor,
        shippingTotalMinor: this.toMinor(shippingNum),
        totalMinor: totalMinorExact,
        updatedAt: new Date(),
      } as any)
      .where(and(eq(orders.companyId, companyId), eq(orders.id, orderId)))
      .execute();
  }

  /**
   * Totals for an order made from a quote, each line taxed as the quote
   * taxed it. Null when the order has no quote, or the quote no tax.
   */
  private async quoteTaxedTotals(
    tx: TxOrDb,
    companyId: string,
    orderId: string,
    discountMinor: number,
    shippingMinor: number,
  ) {
    const taxes = await quoteLineTaxes(tx, companyId, orderId);
    if (!taxes) return null;

    const [items, customItems] = await Promise.all([
      tx
        .select({
          variantId: orderItems.variantId,
          quantity: orderItems.quantity,
          unitPrice: orderItems.unitPrice,
          unitPriceMinor: orderItems.unitPriceMinor,
        })
        .from(orderItems)
        .where(
          and(
            eq(orderItems.companyId, companyId),
            eq(orderItems.orderId, orderId),
          ),
        )
        .execute(),
      tx
        .select({
          name: orderCustomItems.name,
          quantity: orderCustomItems.quantity,
          unitPrice: orderCustomItems.unitPrice,
          unitPriceMinor: orderCustomItems.unitPriceMinor,
        })
        .from(orderCustomItems)
        .where(
          and(
            eq(orderCustomItems.companyId, companyId),
            eq(orderCustomItems.orderId, orderId),
          ),
        )
        .execute(),
    ]);

    const pickMinor = (minor: unknown, major: unknown) =>
      Number(minor ?? 0) > 0 ? Number(minor) : this.toMinor(Number(major ?? 0));
    const line = (
      l: { quantity: unknown; unitPrice: unknown; unitPriceMinor: unknown },
      tax: LineTax | null,
    ) => ({
      quantity: Number(l.quantity ?? 1),
      unitPriceMinor: pickMinor(l.unitPriceMinor, l.unitPrice),
      tax: {
        taxRateBps: tax?.rateBps ?? 0,
        taxInclusive: tax?.inclusive ?? false,
        taxExempt: !tax,
      },
    });

    return this.invoiceTotals.calcDiscountedTotals(
      [
        ...items.map((i: any) => line(i, taxes.forVariant(i.variantId))),
        ...customItems.map((c: any) => line(c, taxes.forCustom(c.name))),
      ],
      discountMinor,
      shippingMinor,
    );
  }

  /** Public, non-transactional entry point to recalculateTotalsInTx —
   * for callers outside this service (POSService, after applyStoreTax
   * writes tax onto the invoice) that need the order row's own totals
   * resynced but aren't already inside one of this service's own
   * transactions. */
  async recalculateTotals(
    companyId: string,
    orderId: string,
    ctx?: { tx?: TxOrDb },
  ) {
    if (ctx?.tx) {
      await this.recalculateTotalsInTx(ctx.tx, companyId, orderId);
      return;
    }
    await this.db.transaction(async (tx) => {
      await this.recalculateTotalsInTx(tx, companyId, orderId);
    });
  }

  /**
   * Order totals with tax, for an order that has no invoice to carry it.
   * Lines and totals are built exactly as createDraftFromOrder and
   * recalculateDraftTotals build them, so a sale comes to the same amount
   * whether or not invoicing is on.
   */
  async recalculateTotalsWithTax(
    companyId: string,
    orderId: string,
    tax: { rateBps: number; isInclusive: boolean } | null,
  ) {
    await this.db.transaction(async (tx) => {
      const [ord] = await tx
        .select({
          shippingTotal: orders.shippingTotal,
          shippingTotalMinor: orders.shippingTotalMinor,
          discountTotal: orders.discountTotal,
          discountTotalMinor: orders.discountTotalMinor,
        })
        .from(orders)
        .where(and(eq(orders.companyId, companyId), eq(orders.id, orderId)))
        .execute();
      if (!ord) throw new NotFoundException('Order not found');

      const items = await tx
        .select({
          quantity: orderItems.quantity,
          unitPrice: orderItems.unitPrice,
          unitPriceMinor: orderItems.unitPriceMinor,
          lineTotal: orderItems.lineTotal,
        })
        .from(orderItems)
        .where(
          and(
            eq(orderItems.companyId, companyId),
            eq(orderItems.orderId, orderId),
          ),
        )
        .execute();

      const customItems = await tx
        .select({
          quantity: orderCustomItems.quantity,
          unitPrice: orderCustomItems.unitPrice,
          unitPriceMinor: orderCustomItems.unitPriceMinor,
          lineTotal: orderCustomItems.lineTotal,
        })
        .from(orderCustomItems)
        .where(
          and(
            eq(orderCustomItems.companyId, companyId),
            eq(orderCustomItems.orderId, orderId),
          ),
        )
        .execute();

      const pickMinor = (minor: unknown, major: unknown) =>
        Number(minor ?? 0) > 0
          ? Number(minor)
          : this.toMinor(Number(major ?? 0));

      const lineTax = {
        taxRateBps: tax?.rateBps ?? 0,
        taxInclusive: tax?.isInclusive ?? false,
        taxExempt: !tax,
      };
      const lines = [...items, ...customItems].map((l) => ({
        quantity: Number(l.quantity ?? 1),
        unitPriceMinor: pickMinor(l.unitPriceMinor, l.unitPrice),
        tax: lineTax,
      }));

      const discountMinor = pickMinor(
        ord.discountTotalMinor,
        ord.discountTotal,
      );
      const shippingMinor = pickMinor(
        ord.shippingTotalMinor,
        ord.shippingTotal,
      );

      const totals = this.invoiceTotals.calcDiscountedTotals(
        lines,
        discountMinor,
        shippingMinor,
      );

      const grossSubtotal = [...items, ...customItems].reduce(
        (sum, l) => sum + Number(l.lineTotal ?? 0),
        0,
      );

      await tx
        .update(orders)
        .set({
          subtotal: grossSubtotal.toFixed(2),
          subtotalMinor: this.toMinor(grossSubtotal),
          discountTotal: (discountMinor / 100).toFixed(2),
          discountTotalMinor: discountMinor,
          taxTotal: (totals.taxMinor / 100).toFixed(2),
          taxTotalMinor: totals.taxMinor,
          shippingTotal: (shippingMinor / 100).toFixed(2),
          shippingTotalMinor: shippingMinor,
          total: (totals.totalMinor / 100).toFixed(2),
          totalMinor: totals.totalMinor,
          updatedAt: new Date(),
        } as any)
        .where(and(eq(orders.companyId, companyId), eq(orders.id, orderId)))
        .execute();
    });

    await this.cache.bumpCompanyVersion(companyId);
  }

  private toMinor(n: number): number {
    return Math.round(n * 100);
  }

  async deleteManualOrder(
    companyId: string,
    orderId: string,
    actor?: User,
    ip?: string,
  ) {
    const result = await this.db.transaction(async (tx) => {
      // 1) Lock order
      const [order] = await tx
        .select()
        .from(orders)
        .where(and(eq(orders.companyId, companyId), eq(orders.id, orderId)))
        .for('update')
        .execute();

      if (!order) {
        throw new NotFoundException('Order not found');
      }

      // 2) Ensure manual/POS order
      if (order.channel === 'online') {
        throw new BadRequestException('Online store orders cannot be deleted');
      }

      // 3) Enforce status rules
      if (!['draft', 'pending_payment'].includes(order.status as any)) {
        throw new BadRequestException(
          `Cannot delete order in status "${order.status}"`,
        );
      }

      // Money taken (or a transfer waiting to be confirmed) stays with its
      // order: deleting it would leave the payment belonging to nothing.
      const [payment] = await tx
        .select({ id: payments.id })
        .from(payments)
        .where(
          and(
            eq(payments.companyId, companyId),
            eq(payments.orderId, order.id),
            inArray(payments.status, ['succeeded', 'pending']),
          ),
        )
        .limit(1)
        .execute();
      if (payment) {
        throw new BadRequestException(
          `${order.orderNumber} has a payment on it, so it can't be deleted. Cancel it instead, and refund the customer if you need to.`,
        );
      }

      // 4) Release whatever the order holds, from its reservation rows —
      //    then drop the rows: the order they record is being deleted.
      await this.stock.releaseOrderReservationsInTx(tx, companyId, order.id);
      await tx
        .delete(inventoryReservations)
        .where(
          and(
            eq(inventoryReservations.companyId, companyId),
            eq(inventoryReservations.orderId, order.id),
          ),
        )
        .execute();

      // 6) Insert order event (before delete)
      await tx.insert(orderEvents).values({
        companyId,
        orderId,
        type: 'deleted',
        fromStatus: order.status,
        toStatus: null,
        actorUserId: actor?.id ?? null,
        ipAddress: ip ?? null,
        message: 'Manual order deleted',
        meta: {
          channel: order.channel,
        },
      });

      // 7) Delete order items first (FK safety)
      await tx
        .delete(orderItems)
        .where(
          and(
            eq(orderItems.companyId, companyId),
            eq(orderItems.orderId, orderId),
          ),
        )
        .execute();

      // In deleteManualOrder, before deleting the order:
      await tx
        .delete(invoices)
        .where(
          and(eq(invoices.companyId, companyId), eq(invoices.orderId, orderId)),
        )
        .execute();

      // 8) Delete order
      await tx
        .delete(orders)
        .where(and(eq(orders.companyId, companyId), eq(orders.id, orderId)))
        .execute();

      // 9) Audit log
      if (actor?.id) {
        await this.audit.logAction({
          action: 'delete',
          entity: 'order',
          entityId: orderId,
          userId: actor.id,
          ipAddress: ip,
          details: 'Deleted manual order',
          changes: {
            companyId,
            orderId,
            channel: order.channel,
            status: order.status,
          },
        });
      }

      return { deleted: true };
    });

    await this.cache.bumpCompanyVersion(companyId);
    return result;
  }
}

/**
 * How a new order starts. A till sale is handed over there and then, and
 * so is a walk-in (the admin's "Walk-in" channel is 'manual') unless it
 * was given an address to deliver to. A quote or a WhatsApp/social order
 * is a delivery once it has an address and undecided until then. A
 * delivery fee added later makes any of them a delivery.
 */
export function initialDeliveryMethod(
  channel: string,
  isFromQuote: boolean,
  hasAddress: boolean,
): 'shipping' | 'in_store' | null {
  if (channel === 'pos') return 'in_store';
  if (hasAddress) return 'shipping';
  return channel === 'manual' && !isFromQuote ? 'in_store' : null;
}
