import { syncDealWithQuote } from 'src/domains/pipeline/deal-value';
import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { NotificationPreferencesService } from 'src/domains/notification/preferences/notification-preferences.service';
import {
  and,
  desc,
  eq,
  ilike,
  isNull,
  ne,
  or,
  sql,
  asc,
  inArray,
  aliasedTable,
} from 'drizzle-orm';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import {
  quoteRequests,
  quoteRequestItems,
  quoteSeries,
} from 'src/infrastructure/drizzle/schema/commerce/quotes/quote-requests.schema';

import { CacheService } from 'src/infrastructure/cache/cache.service';
import { AuditLogService } from 'src/infrastructure/audit/audit-log.service';
import { User } from 'src/domains/iam/types/user.type';
import { CreateQuoteInput } from './input/create-quote.type';
import { UpdateQuoteInput } from './input/update-quote.type';
import { GetQuotesQueryInput } from './input/get-quotes-query.type';
import {
  customerAddresses,
  customers,
  inventoryItems,
  orders,
  pickupLocations,
  productImages,
  products,
  productVariants,
  stores,
  taxes,
} from 'src/infrastructure/drizzle/schema';
import { InvoiceTotalsService } from 'src/domains/billing/invoice/invoice-totals.service';

// Fallback image for default variants that have no image of their own.
const defaultImages = aliasedTable(productImages, 'default_images');
import { ManualOrdersService } from '../orders/manual-orders.service';
import { orderAddressFromSaved } from '../orders/order-address';
import { QuoteNotificationService } from 'src/domains/notification/email/services/quote-notification.service';
import { ZohoBooksService } from 'src/domains/integration/zoho/zoho-books.service';
import { InventoryStockService } from '../inventory/services/inventory-stock.service';
import { NotificationsService } from 'src/domains/notification/in-app/notifications.service';
import { SalesChannel } from './input/sales-channel.type';
import type { OrderDeliveryMethod } from '../orders/input/set-order-delivery.type';
import { DomainEvents } from 'src/infrastructure/events/domain-events';
import { withDimensions } from './quote-line-dimensions';

/** Long enough for a set's contents; short enough to stay on a page. */
export const QUOTE_LINE_NOTE_MAX = 2000;

/** A cleared description is no description. */
export function normaliseLineNote(note: string | null): string | null {
  if (note === null) return null;
  const text = note.replace(/\r\n?/g, '\n').trim();
  return text || null;
}

/**
 * "Valid until" is a day, not a moment. Whatever time arrives, keep the
 * calendar day it names in UTC and store midday, so the date reads the same
 * in Lagos, London and on the server. Null clears it.
 */
export function quoteExpiryDay(value: Date | string | null): Date | null {
  if (value === null || value === '') return null;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new BadRequestException('Pick a valid date for "Valid until".');
  }
  return new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), 12),
  );
}

@Injectable()
export class QuoteService {
  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly cache: CacheService,
    private readonly auditService: AuditLogService,
    private readonly manualOrdersService: ManualOrdersService,
    private readonly quoteNotification: QuoteNotificationService,
    private readonly notifications: NotificationsService,
    private readonly zohoBooks: ZohoBooksService,
    private readonly stock: InventoryStockService,
    private readonly totals: InvoiceTotalsService,
    private readonly notificationPrefs: NotificationPreferencesService,
    private readonly events: DomainEvents,
  ) {}

  // --------------------------------------------------------------------------
  // Helpers
  // --------------------------------------------------------------------------

  private async findQuoteByIdOrThrow(companyId: string, quoteId: string) {
    const row = await this.db.query.quoteRequests.findFirst({
      where: and(
        eq(quoteRequests.companyId, companyId),
        eq(quoteRequests.id, quoteId),
        isNull(quoteRequests.deletedAt),
      ),
    });

    if (!row) throw new NotFoundException('Quote not found');
    return row;
  }

  private async bumpCompany(companyId: string) {
    await this.cache.bumpCompanyVersion(companyId);
  }

  /**
   * The quote_requests.currency column defaults to 'GBP' at the schema
   * level — that default was never meant to be the actual value; every
   * quote must be stamped with its store's real currency at creation
   * time, same pattern as services.service.ts's getStoreCurrency.
   */
  private async getStoreCurrency(storeId: string) {
    const store = await this.db.query.stores.findFirst({
      where: eq(stores.id, storeId),
      columns: { defaultCurrency: true },
    });
    return store?.defaultCurrency ?? 'NGN';
  }

  private formatQuoteNumber(n: number) {
    return `QT-${String(n).padStart(6, '0')}`;
  }

  // Store-scoped via quote_series — each store gets its own QT-000001,
  // 000002, ... sequence instead of sharing one company-wide counter.
  private async getNextQuoteNumberTx(
    tx: db,
    companyId: string,
    storeId: string,
  ) {
    const [existing] = await tx
      .select()
      .from(quoteSeries)
      .where(
        and(
          eq(quoteSeries.companyId, companyId),
          eq(quoteSeries.storeId, storeId),
          eq(quoteSeries.name, 'Default'),
        ),
      )
      .for('update')
      .execute();

    if (!existing) {
      const nextNumber = 1;

      await tx.insert(quoteSeries).values({
        companyId,
        storeId,
        name: 'Default',
        prefix: 'QT-',
        nextNumber: 2,
        updatedAt: new Date(),
      });

      return this.formatQuoteNumber(nextNumber);
    }

    const nextNumber = existing.nextNumber;

    await tx
      .update(quoteSeries)
      .set({
        nextNumber: nextNumber + 1,
        updatedAt: new Date(),
      })
      .where(eq(quoteSeries.id, existing.id))
      .execute();

    return this.formatQuoteNumber(nextNumber);
  }

  /**
   * Recompute per-line tax + quote-level totals (subtotal/discount/
   * shipping/adjustment/tax/total), mirroring InvoiceService's line/total
   * recalculation. Called after any item or header pricing change so the
   * stored totals never drift from the underlying lines.
   *
   * Items with no unitPriceMinor yet (not priced) are excluded from the
   * calc entirely — an un-priced quote line contributes nothing until a
   * price is set, rather than being treated as a zero-priced line.
   */
  private async recalcQuoteTotalsTx(
    tx: db,
    companyId: string,
    quoteId: string,
  ) {
    const [quote] = await tx
      .select()
      .from(quoteRequests)
      .where(eq(quoteRequests.id, quoteId))
      .execute();

    if (!quote) throw new NotFoundException('Quote not found');

    const items = await tx
      .select()
      .from(quoteRequestItems)
      .where(
        and(
          eq(quoteRequestItems.quoteRequestId, quoteId),
          isNull(quoteRequestItems.deletedAt),
        ),
      )
      .execute();

    const pricedItems = items.filter(
      (i) => i.unitPriceMinor !== null && i.unitPriceMinor !== undefined,
    );

    const taxIds = Array.from(
      new Set(pricedItems.map((i) => i.taxId).filter(Boolean)),
    ) as string[];
    const taxMap = new Map<string, typeof taxes.$inferSelect>();

    if (taxIds.length) {
      const taxRows = await tx
        .select()
        .from(taxes)
        .where(and(eq(taxes.companyId, companyId), inArray(taxes.id, taxIds)))
        .execute();
      for (const t of taxRows) taxMap.set(t.id, t);
    }

    // Recompute + persist each priced line's tax/net/total.
    for (const item of pricedItems) {
      const t = item.taxId ? taxMap.get(item.taxId) : null;
      // No taxId selected means no tax — don't fall back to whatever rate
      // was last persisted on the row, or clearing the tax (taxId -> null)
      // silently keeps taxing at the old rate.
      const taxRateBps = item.taxId ? Number(t?.rateBps ?? 0) : 0;
      const taxInclusive = item.taxId
        ? Boolean(t?.isInclusive ?? false)
        : false;
      const taxExempt = Boolean(item.taxExempt ?? false);

      // discountMinor here is per-line (existing field), applied before tax
      const unitAfterDiscount = Math.max(
        Number(item.unitPriceMinor) -
          Math.round(
            Number(item.discountMinor ?? 0) / Number(item.quantity || 1),
          ),
        0,
      );

      const calc = this.totals.calcLine({
        quantity: Number(item.quantity),
        unitPriceMinor: unitAfterDiscount,
        tax: {
          taxRateBps,
          taxInclusive,
          taxExempt,
        },
      });

      await tx
        .update(quoteRequestItems)
        .set({
          taxName: item.taxId ? (t?.name ?? null) : null,
          taxRateBps,
          taxInclusive,
          taxMinor: calc.taxMinor,
          lineNetMinor: calc.lineNetMinor,
          lineTotalMinor: calc.lineTotalMinor,
        })
        .where(eq(quoteRequestItems.id, item.id))
        .execute();
    }

    const freshItems = pricedItems.length
      ? await tx
          .select()
          .from(quoteRequestItems)
          .where(
            and(
              eq(quoteRequestItems.quoteRequestId, quoteId),
              inArray(
                quoteRequestItems.id,
                pricedItems.map((i) => i.id),
              ),
            ),
          )
          .execute()
      : [];

    const lineSubtotalMinor = freshItems.reduce(
      (sum, l) => sum + Number(l.lineNetMinor ?? 0),
      0,
    );
    const lineTaxMinor = freshItems.reduce(
      (sum, l) => sum + Number(l.taxMinor ?? 0),
      0,
    );

    // Header-level discount: flat amount OR percent, not both — percent
    // wins when set (matches the Zoho form, where % is the primary input).
    const discountPercent = Number(quote.discountPercent ?? 0);
    const headerDiscountMinor =
      discountPercent > 0
        ? Math.round((lineSubtotalMinor * discountPercent) / 100)
        : Number(quote.discountMinor ?? 0);

    const taxableBase = Math.max(lineSubtotalMinor - headerDiscountMinor, 0);
    const discountRatio =
      lineSubtotalMinor > 0 ? taxableBase / lineSubtotalMinor : 1;
    const taxAfterDiscount = Math.round(lineTaxMinor * discountRatio);

    const shippingMinor = Number(quote.shippingMinor ?? 0);
    const adjustmentMinor = Number(quote.adjustmentMinor ?? 0);

    const subtotalMinor = lineSubtotalMinor;
    const totalMinor = Math.max(
      taxableBase + taxAfterDiscount + shippingMinor + adjustmentMinor,
      0,
    );

    await tx
      .update(quoteRequests)
      .set({
        subtotalMinor,
        discountMinor: headerDiscountMinor,
        taxMinor: taxAfterDiscount,
        totalMinor,
        updatedAt: new Date(),
      })
      .where(eq(quoteRequests.id, quoteId))
      .execute();

    // A Follow-ups deal follows its quote: its lines and total (VAT and all).
    if (quote.dealId) await syncDealWithQuote(tx, quote.dealId);
  }

  // The customer id comes from the client: it must be one of this store's own customers, or a company-wide one.
  private async findLinkableCustomer(
    companyId: string,
    storeId: string,
    customerId: string,
  ) {
    const [customer] = await this.db
      .select({
        id: customers.id,
        displayName: customers.displayName,
        firstName: customers.firstName,
        lastName: customers.lastName,
        billingEmail: customers.billingEmail,
      })
      .from(customers)
      .where(
        and(
          eq(customers.companyId, companyId),
          eq(customers.id, customerId),
          or(eq(customers.storeId, storeId), isNull(customers.storeId)),
        ),
      )
      .limit(1)
      .execute();

    if (!customer) {
      throw new BadRequestException("That customer isn't in this store.");
    }
    return customer;
  }

  // --------------------------------------------------------------------------
  // CRUD
  // --------------------------------------------------------------------------

  async create(
    companyId: string,
    dto: CreateQuoteInput,
    user?: User,
    ip?: string,
  ) {
    const {
      storeId,
      customerId,
      customerEmail,
      customerNote,
      meta,
      expiresAt,
      customerName,
      paymentTerms,
      dealId,
    } = dto;
    const items = dto.items ?? [];

    if (!items.length && !meta?.isAdmin) {
      throw new BadRequestException('At least one quote item is required.');
    }

    const linked = customerId
      ? await this.findLinkableCustomer(companyId, storeId, customerId)
      : null;

    // No email is fine: a customer doesn't need one. A linked customer's
    // own email fills the gap. The quote still has to be for someone.
    const email = customerEmail?.trim() || linked?.billingEmail?.trim() || null;
    if (!customerId && !customerName?.trim() && !email) {
      throw new BadRequestException(
        'Who is the quote for? Pick a customer or add their name.',
      );
    }

    // A custom line (no product or variant) made by staff keeps the price
    // it was given, checked as addCustomItem checks it. A shopper never
    // prices their own request.
    const isCustomLine = (item: (typeof items)[number]) =>
      !item.productId && !item.variantId;
    const customPrice = (item: (typeof items)[number]) =>
      user && isCustomLine(item) && item.unitPrice != null
        ? Number(item.unitPrice)
        : null;
    for (const item of items) {
      const price = customPrice(item);
      if (price === null) continue;
      if (!item.name?.trim()) {
        throw new BadRequestException('Item name is required');
      }
      if (!Number.isInteger(price) || price < 0) {
        throw new BadRequestException(
          'A custom item needs a whole-number price of 0 or more',
        );
      }
    }

    const currency = await this.getStoreCurrency(storeId);

    // Each line's saved name, worked out in the transaction below and used
    // again for the notification email.
    let lineNames: string[] = items.map((item) => item.name);

    // Made by staff: the location they're working at. Storefront requests
    // have no one behind them and no location.
    const locationId = user?.id
      ? await this.workingLocationOf(user.id, storeId)
      : null;

    const created = await this.db.transaction(async (tx) => {
      const quoteNumber = await this.getNextQuoteNumberTx(
        tx,
        companyId,
        storeId,
      );

      const [quote] = await tx
        .insert(quoteRequests)
        .values({
          companyId,
          storeId,
          quoteNumber,
          customerId,
          customerEmail: email,
          customerNote,
          customerName,
          paymentTerms,
          meta,
          expiresAt,
          status: 'new',
          currency,
          dealId: dealId ?? null,
          locationId,
        })
        .returning()
        .execute();

      if (!items.length) {
        return quote;
      }

      const variantIds = Array.from(
        new Set(items.map((i) => i.variantId).filter(Boolean) as string[]),
      );

      // Product, name and image come from the variant, as addItems does:
      // the caller's name is only the product's (the admin's New quote
      // page and the storefront both send it bare, the variant apart), so
      // lines saved from it had no variant in their name, which the PDF
      // and a converted order print, and no product.
      const variants = variantIds.length
        ? await tx
            .select({
              id: productVariants.id,
              productId: productVariants.productId,
              productName: products.name,
              title: productVariants.title,
              imageUrl: sql<
                string | null
              >`COALESCE(${productImages.url}, ${defaultImages.url})`,
              price: productVariants.regularPrice,
              salesPrice: productVariants.salePrice,
              currency: productVariants.currency,
            })
            .from(productVariants)
            .leftJoin(products, eq(products.id, productVariants.productId))
            .leftJoin(
              productImages,
              eq(productImages.id, productVariants.imageId),
            )
            .leftJoin(
              defaultImages,
              eq(defaultImages.id, products.defaultImageId),
            )
            .where(inArray(productVariants.id, variantIds))
            .execute()
        : [];

      const variantById = new Map<
        string,
        {
          productId: string | null;
          productName: string | null;
          title: string | null;
          imageUrl: string | null;
          unitPrice: number | null;
          currency: string | null;
        }
      >(
        variants.map((v) => {
          const hasSalesPrice =
            v.salesPrice !== null &&
            v.salesPrice !== undefined &&
            Number(v.salesPrice) > 0;

          const unitPrice = (hasSalesPrice ? v.salesPrice : v.price) ?? null;

          return [
            v.id,
            {
              productId: v.productId ?? null,
              productName: v.productName ?? null,
              // A one-variant product's placeholder title isn't a variant.
              title: v.title && v.title !== 'Default Title' ? v.title : null,
              imageUrl: v.imageUrl ?? null,
              // unitPriceMinor is a naming leftover — this column actually
              // stores the plain naira decimal from productVariants as-is,
              // no minor-unit conversion.
              unitPrice: unitPrice === null ? null : Number(unitPrice),
              currency: v.currency ?? null,
            },
          ];
        }),
      );

      for (const it of items) {
        if (it.variantId && !variantById.has(it.variantId)) {
          throw new BadRequestException(`Variant not found: ${it.variantId}`);
        }
      }

      // "Product - Variant", as addItems names a line; a line without a
      // variant (custom) keeps the name it was sent with.
      lineNames = items.map((item) => {
        const variant = item.variantId
          ? variantById.get(item.variantId)
          : undefined;
        if (!variant) return item.name.trim();
        return [variant.productName || item.name, variant.title]
          .filter(Boolean)
          .join(' - ');
      });

      await tx
        .insert(quoteRequestItems)
        .values(
          items.map((item, index) => {
            const variant = item.variantId
              ? (variantById.get(item.variantId) ?? null)
              : null;

            return {
              quoteRequestId: quote.id,
              productId: variant?.productId ?? item.productId ?? null,
              variantId: item.variantId ?? null,
              nameSnapshot: lineNames[index],
              variantSnapshot: item.variantLabel ?? variant?.title ?? null,
              attributes: item.attributes ?? null,
              imageUrl: item.imageUrl ?? variant?.imageUrl ?? null,
              quantity: item.quantity ?? 1,
              position: index + 1,
              unitPriceMinor: variant?.unitPrice ?? customPrice(item),
            } as any;
          }),
        )
        .execute();

      // Storefront/admin submissions can arrive already priced (variant's
      // current regular/sale price) — recalc so subtotal/tax/total reflect
      // that immediately, not just after the first staff edit.
      await this.recalcQuoteTotalsTx(tx, companyId, quote.id);

      return quote;
    });

    // Only a shopper's request from the storefront is news to the team. A
    // quote made by staff (admin, the app, or from a deal) was made by
    // someone already looking at it, so it sends no email or alert.
    const fromStorefront = !user;

    if (fromStorefront && items.length) {
      const [store] = await this.db
        .select({ storeEmail: stores.storeEmail, name: stores.name })
        .from(stores)
        .where(eq(stores.id, dto.storeId))
        .limit(1);

      // The store's email and everyone on its list who wants order emails.
      const quoteRecipients = await this.notificationPrefs.storeEmailRecipients(
        dto.storeId,
        'orders',
      );

      await this.quoteNotification.sendQuoteNotification({
        to: quoteRecipients.length ? quoteRecipients : [''],
        fromName: store?.name || 'Quote Request',
        storeName: store?.name,
        quoteId: created.id,
        // A storefront request always has one; its form requires it.
        customerEmail: created.customerEmail ?? '',
        customerNote: created.customerNote ?? null,
        items: items.map((it, index) => ({
          name: lineNames[index] ?? it.name,
          quantity: it.quantity,
        })),
      });
    }

    if (fromStorefront) {
      this.notifications
        .create({
          companyId,
          storeId: created.storeId,
          type: 'new_quote',
          title: 'New quote request',
          body: `${created.customerName ?? created.customerEmail ?? 'A customer'} submitted a quote with ${items.length} item${items.length !== 1 ? 's' : ''}`,
          data: {
            quoteId: created.id,
            quoteNumber: (created as any).quoteNumber ?? null,
            customerEmail: created.customerEmail ?? null,
            customerName: created.customerName ?? null,
            itemsCount: items.length,
          },
          channel: 'both',
        })
        .catch(console.error);
    }

    await this.bumpCompany(companyId);

    if (user && ip) {
      await this.auditService.logAction({
        action: 'create',
        entity: 'quote_request',
        entityId: created.id,
        userId: user.id,
        ipAddress: ip,
        details: 'Created quote request',
        changes: {
          companyId,
          storeId: created.storeId,
          quoteNumber: (created as any).quoteNumber ?? null,
          customerEmail: created.customerEmail,
          itemsCount: items.length,
        },
      });
    }

    return created;
  }

  async createFromStorefront(
    storeId: string,
    dto: CreateQuoteInput,
    ip?: string,
  ) {
    const store = await this.db.query.stores.findFirst({
      where: eq(stores.id, storeId),
    });

    if (!store) {
      throw new NotFoundException('Store not found');
    }

    const created = await this.create(
      store.companyId,
      {
        ...dto,
        storeId,
      },
      undefined,
      ip,
    );

    this.events.emit('quote.requested', {
      companyId: store.companyId,
      storeId,
      quoteId: created.id,
    });

    return created;
  }

  async addItems(
    companyId: string,
    quoteId: string,
    items: {
      variantId?: string | null;
      quantity?: number;
    }[],
    user?: User,
    ip?: string,
  ) {
    if (!items?.length) {
      throw new BadRequestException('No items provided');
    }

    const updated = await this.db.transaction(async (tx) => {
      const [quote] = await tx
        .select()
        .from(quoteRequests)
        .where(
          and(
            eq(quoteRequests.companyId, companyId),
            eq(quoteRequests.id, quoteId),
            isNull(quoteRequests.deletedAt),
          ),
        )
        .execute();

      if (!quote) throw new NotFoundException('Quote not found');

      const normalizedItems = items
        .filter((i) => i.variantId)
        .map((i) => ({
          variantId: i.variantId as string,
          quantity: Math.max(1, Number(i.quantity ?? 1)),
        }));

      const variantIds = Array.from(
        new Set(normalizedItems.map((i) => i.variantId)),
      );

      if (!variantIds.length) {
        throw new BadRequestException(
          'At least one valid variantId is required',
        );
      }

      const variants = await tx
        .select({
          id: productVariants.id,
          productId: productVariants.productId,
          productName: products.name,
          title: productVariants.title,
          imageId: productVariants.imageId,
          price: productVariants.regularPrice,
          salesPrice: productVariants.salePrice,
          currency: productVariants.currency,
          imageUrl: sql<
            string | null
          >`COALESCE(${productImages.url}, ${defaultImages.url})`,
        })
        .from(productVariants)
        .leftJoin(products, eq(products.id, productVariants.productId))
        .leftJoin(productImages, eq(productImages.id, productVariants.imageId))
        .leftJoin(defaultImages, eq(defaultImages.id, products.defaultImageId))
        .where(inArray(productVariants.id, variantIds))
        .execute();

      const variantById = new Map<
        string,
        {
          productId: string | null;
          productName: string | null;
          title: string | null;
          imageUrl: string | null;
          unitPrice: number | null;
          currency: string | null;
        }
      >(
        variants.map((v) => {
          const hasSalesPrice =
            v.salesPrice !== null &&
            v.salesPrice !== undefined &&
            Number(v.salesPrice) > 0;

          const unitPrice = (hasSalesPrice ? v.salesPrice : v.price) ?? null;

          return [
            v.id,
            {
              productId: v.productId ?? null,
              productName: v.productName ?? null,
              title: v.title ?? null,
              imageUrl: v.imageUrl ?? null,
              // See comment at the other variantById map above — stored
              // as-is, no minor-unit conversion.
              unitPrice: unitPrice === null ? null : Number(unitPrice),
              currency: v.currency ?? null,
            },
          ];
        }),
      );

      for (const it of normalizedItems) {
        if (!variantById.has(it.variantId)) {
          throw new BadRequestException(`Variant not found: ${it.variantId}`);
        }
      }

      // merge duplicate variantIds from request
      const qtyByVariantId = new Map<string, number>();
      for (const item of normalizedItems) {
        qtyByVariantId.set(
          item.variantId,
          (qtyByVariantId.get(item.variantId) ?? 0) + item.quantity,
        );
      }

      const existingRows = await tx
        .select({
          id: quoteRequestItems.id,
          variantId: quoteRequestItems.variantId,
          quantity: quoteRequestItems.quantity,
        })
        .from(quoteRequestItems)
        .where(
          and(
            eq(quoteRequestItems.quoteRequestId, quoteId),
            inArray(
              quoteRequestItems.variantId,
              Array.from(qtyByVariantId.keys()),
            ),
            isNull(quoteRequestItems.deletedAt),
          ),
        )
        .execute();

      const existingByVariantId = new Map(
        existingRows.map((row) => [row.variantId, row]),
      );

      // update existing rows
      for (const [variantId, addQty] of qtyByVariantId.entries()) {
        const existing = existingByVariantId.get(variantId);
        if (!existing) continue;

        await tx
          .update(quoteRequestItems)
          .set({
            quantity: Number(existing.quantity ?? 0) + addQty,
            updatedAt: new Date(),
          } as any)
          .where(eq(quoteRequestItems.id, existing.id))
          .execute();
      }

      // insert only new variants
      const newVariantIds = Array.from(qtyByVariantId.keys()).filter(
        (variantId) => !existingByVariantId.has(variantId),
      );

      if (newVariantIds.length) {
        const [{ maxPosition }] = await tx
          .select({
            maxPosition: sql<number>`coalesce(max(${quoteRequestItems.position}), 0)`,
          })
          .from(quoteRequestItems)
          .where(
            and(
              eq(quoteRequestItems.quoteRequestId, quoteId),
              isNull(quoteRequestItems.deletedAt),
            ),
          )
          .execute();

        await tx
          .insert(quoteRequestItems)
          .values(
            newVariantIds.map((variantId, index) => {
              const variant = variantById.get(variantId)!;

              const nameSnapshot = [variant.productName, variant.title]
                .filter(Boolean)
                .join(' - ');

              if (!nameSnapshot) {
                throw new BadRequestException(
                  `Product name/title missing for variant: ${variantId}`,
                );
              }

              return {
                companyId,
                quoteRequestId: quote.id,
                productId: variant.productId,
                variantId,
                nameSnapshot,
                variantSnapshot: variant.title ?? null,
                attributes: null,
                imageUrl: variant.imageUrl,
                quantity: qtyByVariantId.get(variantId) ?? 1,
                position: Number(maxPosition ?? 0) + index + 1,
                unitPriceMinor: variant.unitPrice,
              } as any;
            }),
          )
          .execute();
      }

      await this.recalcQuoteTotalsTx(tx, companyId, quoteId);

      return quote;
    });

    await this.bumpCompany(companyId);

    if (user && ip) {
      await this.auditService.logAction({
        action: 'update',
        entity: 'quote_request',
        entityId: quoteId,
        userId: user.id,
        ipAddress: ip,
        details: 'Added items to quote request',
        changes: {
          companyId,
          quoteId,
          itemsCount: items.length,
        },
      });
    }

    return updated;
  }

  /**
   * Custom line item — an ad-hoc charge with no product/variant behind it
   * (e.g. a delivery fee, a bespoke service). quote_request_items already
   * has nullable productId/variantId for exactly this case, so this is a
   * regular row in the same table, not a sibling table like the orders
   * side uses.
   *
   * NOTE: despite the column name, unitPriceMinor on this table stores
   * MAJOR units (naira) — see the identical comment in updateItems above.
   * Do not multiply by 100 here.
   */
  async addCustomItem(
    companyId: string,
    quoteId: string,
    input: {
      name: string;
      unitPrice: number;
      quantity?: number;
      note?: string | null;
    },
    user?: User,
    ip?: string,
  ) {
    const name = input.name?.trim();
    if (!name) throw new BadRequestException('Item name is required');

    const unitPrice = Number(input.unitPrice);
    if (!Number.isFinite(unitPrice) || unitPrice < 0) {
      throw new BadRequestException('unitPrice must be a non-negative number');
    }
    if (!Number.isInteger(unitPrice)) {
      throw new BadRequestException('unitPrice must be a whole number');
    }

    const quantity = Math.trunc(Number(input.quantity ?? 1));
    if (quantity <= 0) throw new BadRequestException('Quantity must be > 0');

    const updated = await this.db.transaction(async (tx) => {
      const [quote] = await tx
        .select()
        .from(quoteRequests)
        .where(
          and(
            eq(quoteRequests.companyId, companyId),
            eq(quoteRequests.id, quoteId),
            isNull(quoteRequests.deletedAt),
          ),
        )
        .execute();

      if (!quote) throw new NotFoundException('Quote not found');

      const [{ maxPosition }] = await tx
        .select({
          maxPosition: sql<number>`coalesce(max(${quoteRequestItems.position}), 0)`,
        })
        .from(quoteRequestItems)
        .where(
          and(
            eq(quoteRequestItems.quoteRequestId, quoteId),
            isNull(quoteRequestItems.deletedAt),
          ),
        )
        .execute();

      const [row] = await tx
        .insert(quoteRequestItems)
        .values({
          companyId,
          quoteRequestId: quote.id,
          productId: null,
          variantId: null,
          nameSnapshot: name,
          variantSnapshot: null,
          attributes: null,
          imageUrl: null,
          quantity,
          position: Number(maxPosition ?? 0) + 1,
          unitPriceMinor: unitPrice,
          lineNote: input.note ?? null,
        } as any)
        .returning()
        .execute();

      await this.recalcQuoteTotalsTx(tx, companyId, quoteId);

      return row;
    });

    await this.bumpCompany(companyId);

    if (user && ip) {
      await this.auditService.logAction({
        action: 'create',
        entity: 'quote_request_item',
        entityId: updated.id,
        userId: user.id,
        ipAddress: ip,
        details: 'Added custom item to quote request',
        changes: { companyId, quoteId, name, unitPrice, quantity },
      });
    }

    return updated;
  }

  async updateItems(
    companyId: string,
    quoteId: string,
    items: {
      itemId: string;
      quantity?: number;
      unitPriceMinor?: number;
      taxId?: string | null;
      taxExempt?: boolean;
      /** The line's description, printed under it on the quote PDF. */
      note?: string | null;
    }[],
    user?: User,
    ip?: string,
  ) {
    if (!items?.length) {
      throw new BadRequestException('No items provided');
    }

    const updated = await this.db.transaction(async (tx) => {
      const [quote] = await tx
        .select()
        .from(quoteRequests)
        .where(
          and(
            eq(quoteRequests.companyId, companyId),
            eq(quoteRequests.id, quoteId),
            isNull(quoteRequests.deletedAt),
          ),
        )
        .execute();

      if (!quote) {
        throw new NotFoundException('Quote not found');
      }

      const itemIds = Array.from(
        new Set(items.map((i) => i.itemId).filter(Boolean)),
      );

      if (!itemIds.length) {
        throw new BadRequestException('At least one valid itemId is required');
      }

      const existingItems = await tx
        .select({
          id: quoteRequestItems.id,
        })
        .from(quoteRequestItems)
        .where(
          and(
            eq(quoteRequestItems.quoteRequestId, quoteId),
            inArray(quoteRequestItems.id, itemIds),
            isNull(quoteRequestItems.deletedAt),
          ),
        )
        .execute();

      const existingItemIds = new Set(existingItems.map((i) => i.id));

      for (const item of items) {
        if (!existingItemIds.has(item.itemId)) {
          throw new NotFoundException(`Quote item not found: ${item.itemId}`);
        }

        if (
          item.quantity === undefined &&
          item.unitPriceMinor === undefined &&
          item.taxId === undefined &&
          item.taxExempt === undefined &&
          item.note === undefined
        ) {
          throw new BadRequestException(
            `Nothing to update for item: ${item.itemId}`,
          );
        }

        if (item.quantity !== undefined) {
          const quantity = Number(item.quantity);
          if (!Number.isFinite(quantity) || quantity <= 0) {
            throw new BadRequestException(
              `Invalid quantity for item: ${item.itemId}`,
            );
          }
        }

        if (item.note !== undefined && item.note !== null) {
          if (typeof item.note !== 'string') {
            throw new BadRequestException(
              `Invalid description for item: ${item.itemId}`,
            );
          }
          if (item.note.length > QUOTE_LINE_NOTE_MAX) {
            throw new BadRequestException(
              `Keep a line's description under ${QUOTE_LINE_NOTE_MAX} characters.`,
            );
          }
        }

        if (item.unitPriceMinor !== undefined) {
          const price = Number(item.unitPriceMinor);
          // Despite the column name, this stores MAJOR units (naira) — see
          // the values in production. It is an `integer` column, so whole
          // naira only; reject fractions rather than letting PG truncate.
          if (!Number.isFinite(price) || price < 0) {
            throw new BadRequestException(
              `Invalid price for item: ${item.itemId}`,
            );
          }
          if (!Number.isInteger(price)) {
            throw new BadRequestException(
              `Price must be a whole number for item: ${item.itemId}`,
            );
          }
        }
      }

      for (const item of items) {
        const patch: Record<string, unknown> = { updatedAt: new Date() };
        if (item.quantity !== undefined) {
          patch.quantity = Number(item.quantity);
        }
        if (item.unitPriceMinor !== undefined) {
          patch.unitPriceMinor = Number(item.unitPriceMinor);
        }
        if (item.taxId !== undefined) {
          patch.taxId = item.taxId || null;
        }
        if (item.taxExempt !== undefined) {
          patch.taxExempt = Boolean(item.taxExempt);
        }
        if (item.note !== undefined) {
          patch.lineNote = normaliseLineNote(item.note);
        }

        await tx
          .update(quoteRequestItems)
          .set(patch as any)
          .where(
            and(
              eq(quoteRequestItems.id, item.itemId),
              eq(quoteRequestItems.quoteRequestId, quoteId),
              isNull(quoteRequestItems.deletedAt),
            ),
          )
          .execute();
      }

      await this.recalcQuoteTotalsTx(tx, companyId, quoteId);

      return quote;
    });

    await this.bumpCompany(companyId);

    if (user && ip) {
      await this.auditService.logAction({
        action: 'update',
        entity: 'quote_request',
        entityId: quoteId,
        userId: user.id,
        ipAddress: ip,
        details: 'Updated quote request items',
        changes: {
          companyId,
          quoteId,
          itemsCount: items.length,
          items: items.map((i) => ({
            itemId: i.itemId,
            quantity: i.quantity,
            unitPriceMinor: i.unitPriceMinor,
          })),
        },
      });
    }

    return updated;
  }

  async removeItems(
    companyId: string,
    quoteId: string,
    itemIds: string[],
    user?: User,
    ip?: string,
  ) {
    if (!itemIds?.length) {
      throw new BadRequestException('No itemIds provided');
    }

    const updated = await this.db.transaction(async (tx) => {
      const [quote] = await tx
        .select()
        .from(quoteRequests)
        .where(
          and(
            eq(quoteRequests.companyId, companyId),
            eq(quoteRequests.id, quoteId),
            isNull(quoteRequests.deletedAt),
          ),
        )
        .execute();

      if (!quote) {
        throw new NotFoundException('Quote not found');
      }

      const uniqueItemIds = Array.from(new Set(itemIds.filter(Boolean)));

      const existingItems = await tx
        .select({
          id: quoteRequestItems.id,
        })
        .from(quoteRequestItems)
        .where(
          and(
            eq(quoteRequestItems.quoteRequestId, quoteId),
            inArray(quoteRequestItems.id, uniqueItemIds),
            isNull(quoteRequestItems.deletedAt),
          ),
        )
        .execute();

      const existingItemIds = new Set(existingItems.map((i) => i.id));

      for (const itemId of uniqueItemIds) {
        if (!existingItemIds.has(itemId)) {
          throw new NotFoundException(`Quote item not found: ${itemId}`);
        }
      }

      await tx
        .delete(quoteRequestItems)
        .where(
          and(
            eq(quoteRequestItems.quoteRequestId, quoteId),
            inArray(quoteRequestItems.id, uniqueItemIds),
          ),
        )
        .execute();

      await this.recalcQuoteTotalsTx(tx, companyId, quoteId);

      return quote;
    });

    await this.bumpCompany(companyId);

    if (user && ip) {
      await this.auditService.logAction({
        action: 'update',
        entity: 'quote_request',
        entityId: quoteId,
        userId: user.id,
        ipAddress: ip,
        details: 'Removed items from quote request',
        changes: {
          companyId,
          quoteId,
          itemIds,
          itemsCount: itemIds.length,
        },
      });
    }

    return updated;
  }

  /**
   * Update quote-level pricing (discount/shipping/adjustment/tax mode) —
   * the Zoho-style header fields shown under the item table. Converted
   * quotes are locked, same as update().
   */
  async updateQuotePricing(
    companyId: string,
    quoteId: string,
    dto: {
      discountMinor?: number;
      discountPercent?: number;
      shippingMinor?: number;
      adjustmentMinor?: number;
      taxInclusive?: boolean;
    },
    user?: User,
    ip?: string,
  ) {
    const updated = await this.db.transaction(async (tx) => {
      const [quote] = await tx
        .select()
        .from(quoteRequests)
        .where(
          and(
            eq(quoteRequests.companyId, companyId),
            eq(quoteRequests.id, quoteId),
            isNull(quoteRequests.deletedAt),
          ),
        )
        .execute();

      if (!quote) throw new NotFoundException('Quote not found');

      if (quote.status === 'converted') {
        throw new BadRequestException('Converted quotes cannot be repriced');
      }

      const patch: Record<string, unknown> = { updatedAt: new Date() };
      if (dto.discountMinor !== undefined) {
        if (dto.discountMinor < 0) {
          throw new BadRequestException('discountMinor cannot be negative');
        }
        patch.discountMinor = Math.trunc(dto.discountMinor);
        // Flat discount and percent are mutually exclusive inputs — setting
        // one clears the other, matching the Zoho form's single field.
        patch.discountPercent = '0';
      }
      if (dto.discountPercent !== undefined) {
        if (dto.discountPercent < 0 || dto.discountPercent > 100) {
          throw new BadRequestException(
            'discountPercent must be between 0 and 100',
          );
        }
        patch.discountPercent = String(dto.discountPercent);
        patch.discountMinor = 0;
      }
      if (dto.shippingMinor !== undefined) {
        if (dto.shippingMinor < 0) {
          throw new BadRequestException('shippingMinor cannot be negative');
        }
        patch.shippingMinor = Math.trunc(dto.shippingMinor);
      }
      if (dto.adjustmentMinor !== undefined) {
        patch.adjustmentMinor = Math.trunc(dto.adjustmentMinor);
      }
      if (dto.taxInclusive !== undefined) {
        patch.taxInclusive = Boolean(dto.taxInclusive);
      }

      await tx
        .update(quoteRequests)
        .set(patch as any)
        .where(eq(quoteRequests.id, quoteId))
        .execute();

      await this.recalcQuoteTotalsTx(tx, companyId, quoteId);

      return quote;
    });

    await this.bumpCompany(companyId);

    if (user && ip) {
      await this.auditService.logAction({
        action: 'update',
        entity: 'quote_request',
        entityId: quoteId,
        userId: user.id,
        ipAddress: ip,
        details: 'Updated quote pricing',
        changes: { companyId, quoteId, ...dto },
      });
    }

    return updated;
  }

  /**
   * List quotes (store-scoped) + cached, with optional search & limit
   */
  /**
   * One grouped-count query for every status tab, instead of the admin UI
   * firing a separate full findAll() call per tab just to read `count`.
   */
  /**
   * A quote's location for the location dropdown: where it was made, else
   * the location of the order it became. Null (storefront requests, older
   * quotes) shows only under All locations.
   */
  private quoteAt(locationId: string | undefined) {
    if (!locationId) return undefined;
    return sql`coalesce(
      ${quoteRequests.locationId},
      (select o.origin_inventory_location_id from orders o
        where o.id = ${quoteRequests.convertedOrderId})
    ) = ${locationId}::uuid`;
  }

  /**
   * Where the person creating a quote is working, in its store: their
   * current location, else their home there, else any of theirs there.
   */
  private async workingLocationOf(userId: string, storeId: string) {
    const rows = await this.db.execute(sql`
      select coalesce(
        (select il.id from users u
           join inventory_locations il on il.id = u.current_location_id
          where u.id = ${userId} and il.store_id = ${storeId}),
        (select ul.location_id from user_locations ul
           join inventory_locations il on il.id = ul.location_id
          where ul.user_id = ${userId} and il.store_id = ${storeId}
          order by ul.is_home desc, ul.created_at
          limit 1)
      ) as id`);
    const row = (rows as any).rows?.[0] ?? (rows as any)[0];
    return (row?.id as string | null) ?? null;
  }

  async getStatusCounts(
    companyId: string,
    storeId: string,
    locationId?: string,
  ) {
    const rows = await this.db
      .select({
        status: quoteRequests.status,
        count: sql<number>`count(*)`,
      })
      .from(quoteRequests)
      .where(
        and(
          eq(quoteRequests.companyId, companyId),
          eq(quoteRequests.storeId, storeId),
          isNull(quoteRequests.deletedAt),
          this.quoteAt(locationId),
        ),
      )
      .groupBy(quoteRequests.status)
      .execute();

    const byStatus: Record<string, number> = {};
    let allExcludingArchived = 0;

    for (const row of rows) {
      const n = Number(row.count ?? 0);
      byStatus[row.status as string] = n;
      if (row.status !== 'archived') allExcludingArchived += n;
    }

    return { all: allExcludingArchived, byStatus };
  }

  async findAll(companyId: string, query: GetQuotesQueryInput) {
    const limit = Math.min(Number(query.limit ?? 50), 200);
    const offset = Number(query.offset ?? 0);

    const where = and(
      eq(quoteRequests.companyId, companyId),
      eq(quoteRequests.storeId, query.storeId),
      isNull(quoteRequests.deletedAt),
      this.quoteAt(query.locationId),
      query.status ? eq(quoteRequests.status, query.status as any) : undefined,
      query.includeArchived
        ? undefined
        : ne(quoteRequests.status, 'archived' as any),
      query.search
        ? or(
            ilike(sql`${quoteRequests.id}::text`, `%${query.search}%`),
            ilike(quoteRequests.quoteNumber, `%${query.search}%`),
            ilike(quoteRequests.customerName, `%${query.search}%`),
            ilike(quoteRequests.customerEmail, `%${query.search}%`),
            ilike(quoteRequests.customerNote, `%${query.search}%`),
          )
        : undefined,
    );

    // rows + count share filters but not results — run in parallel.
    const [rows, [{ count }]] = await Promise.all([
      this.db
        .select()
        .from(quoteRequests)
        .where(where)
        .orderBy(desc(quoteRequests.createdAt))
        .limit(limit)
        .offset(offset)
        .execute(),
      this.db
        .select({ count: sql<number>`count(*)` })
        .from(quoteRequests)
        .where(where)
        .execute(),
    ]);

    return { rows, count: Number(count ?? 0), limit, offset };
  }

  /**
   * Get a single quote with items (cached)
   */
  async findOne(companyId: string, quoteId: string) {
    // 'dimensions' in the key: quotes cached before lines carried their
    // dimensions aren't served without them.
    const cacheKey = ['quotes', quoteId, 'dimensions'];

    return this.cache.getOrSetVersioned(companyId, cacheKey, async () => {
      const quote = await this.findQuoteByIdOrThrow(companyId, quoteId);

      const items = await this.db
        .select()
        .from(quoteRequestItems)
        .where(
          and(
            eq(quoteRequestItems.quoteRequestId, quoteId),
            isNull(quoteRequestItems.deletedAt),
          ),
        )
        .orderBy(quoteRequestItems.position)
        .execute();

      return { ...quote, items: await withDimensions(this.db, items) };
    });
  }

  /**
   * Update quote metadata / status (NOT items) + audit + bump cache
   */
  async update(
    companyId: string,
    quoteId: string,
    dto: UpdateQuoteInput,
    user?: User,
    ip?: string,
  ) {
    const existing = await this.findQuoteByIdOrThrow(companyId, quoteId);

    if (
      dto.status &&
      dto.status !== existing.status &&
      existing.status === 'converted'
    ) {
      throw new BadRequestException('Converted quotes cannot change status');
    }

    const nextStatus = dto.status ?? existing.status;

    const changingCustomer =
      dto.customerId !== undefined && dto.customerId !== existing.customerId;
    if (changingCustomer && existing.status === 'converted') {
      throw new BadRequestException(
        "A converted quote's customer can't be changed. Change it on the order instead.",
      );
    }

    // Linking a customer brings their name and email onto the quote, unless the caller set those itself.
    const customer =
      changingCustomer && dto.customerId
        ? await this.findLinkableCustomer(
            companyId,
            existing.storeId,
            dto.customerId,
          )
        : null;
    const customerFullName = customer
      ? customer.displayName ||
        [customer.firstName, customer.lastName].filter(Boolean).join(' ') ||
        null
      : null;

    const [updated] = await this.db
      .update(quoteRequests)
      .set({
        status: nextStatus,
        customerId:
          dto.customerId === undefined ? existing.customerId : dto.customerId,
        customerEmail:
          dto.customerEmail ?? customer?.billingEmail ?? existing.customerEmail,
        customerName:
          dto.customerName ?? customerFullName ?? existing.customerName,
        customerNote:
          dto.customerNote === undefined
            ? existing.customerNote
            : dto.customerNote,
        paymentTerms:
          dto.paymentTerms === undefined
            ? existing.paymentTerms
            : dto.paymentTerms,
        expiresAt:
          dto.expiresAt === undefined
            ? existing.expiresAt
            : quoteExpiryDay(dto.expiresAt),
        meta: dto.meta ?? existing.meta,
        archivedAt:
          nextStatus === 'archived'
            ? (existing.archivedAt ?? new Date())
            : (existing.archivedAt ?? null),
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(quoteRequests.id, quoteId),
          eq(quoteRequests.companyId, companyId),
          isNull(quoteRequests.deletedAt),
        ),
      )
      .returning()
      .execute();

    if (!updated) throw new NotFoundException('Quote not found');

    // Archiving or restoring changes which quote a deal's value follows.
    if (updated.dealId && updated.status !== existing.status) {
      await syncDealWithQuote(this.db, updated.dealId);
    }

    await this.bumpCompany(companyId);

    if (user && ip) {
      await this.auditService.logAction({
        action: 'update',
        entity: 'quote_request',
        entityId: updated.id,
        userId: user.id,
        ipAddress: ip,
        details: 'Updated quote request',
        changes: {
          companyId,
          quoteId,
          before: {
            status: existing.status,
            customerId: existing.customerId ?? null,
            customerName: existing.customerName ?? null,
            customerEmail: existing.customerEmail,
            customerNote: existing.customerNote ?? null,
            meta: existing.meta ?? null,
            archivedAt: existing.archivedAt ?? null,
          },
          after: {
            status: updated.status,
            customerId: updated.customerId ?? null,
            customerName: updated.customerName ?? null,
            customerEmail: updated.customerEmail,
            customerNote: updated.customerNote ?? null,
            meta: updated.meta ?? null,
            archivedAt: updated.archivedAt ?? null,
          },
        },
      });
    }

    return updated;
  }

  /**
   * Soft delete + audit + bump cache
   */
  async remove(companyId: string, quoteId: string, user?: User, ip?: string) {
    const existing = await this.findQuoteByIdOrThrow(companyId, quoteId);

    const [deleted] = await this.db
      .update(quoteRequests)
      .set({
        deletedAt: new Date(),
        archivedAt: existing.archivedAt ?? new Date(),
        status: 'archived',
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(quoteRequests.id, quoteId),
          eq(quoteRequests.companyId, companyId),
        ),
      )
      .returning()
      .execute();

    if (!deleted) throw new NotFoundException('Quote not found');

    // The deal goes back to its previous quote, or its products.
    if (deleted.dealId) await syncDealWithQuote(this.db, deleted.dealId);

    await this.bumpCompany(companyId);

    if (user && ip) {
      await this.auditService.logAction({
        action: 'delete',
        entity: 'quote_request',
        entityId: quoteId,
        userId: user.id,
        ipAddress: ip,
        details: 'Deleted quote request',
        changes: {
          companyId,
          quoteId,
          storeId: existing.storeId,
          customerEmail: existing.customerEmail,
          status: existing.status,
        },
      });
    }

    return { success: true };
  }

  // A customer's default shipping and billing addresses in the order shape:
  // default shipping (else the first saved), default billing (else shipping).
  private async customerDefaultOrderAddresses(
    tx: db,
    companyId: string,
    customerId: string,
  ) {
    const [customer] = await tx
      .select({ billingEmail: customers.billingEmail, phone: customers.phone })
      .from(customers)
      .where(
        and(eq(customers.companyId, companyId), eq(customers.id, customerId)),
      )
      .limit(1)
      .execute();

    const saved = customer
      ? await tx
          .select()
          .from(customerAddresses)
          .where(
            and(
              eq(customerAddresses.companyId, companyId),
              eq(customerAddresses.customerId, customerId),
            ),
          )
          .orderBy(asc(customerAddresses.createdAt))
          .execute()
      : [];

    const shipping = saved.find((a) => a.isDefaultShipping) ?? saved[0];
    const billing = saved.find((a) => a.isDefaultBilling) ?? shipping;

    return {
      shippingAddress: shipping
        ? orderAddressFromSaved(shipping, customer)
        : null,
      billingAddress: billing ? orderAddressFromSaved(billing, customer) : null,
    };
  }

  private async convertToManualOrderTx(
    tx: db,
    companyId: string,
    quoteId: string,
    input: {
      originInventoryLocationId: string;
      currency: string;
      channel?: SalesChannel;
      fulfillmentModel?: 'stock_first' | 'payment_first';
      shippingAddress?: any;
      billingAddress?: any;
      customerId?: string | null;
      skipDraft?: boolean;
      deliveryMethodType?: OrderDeliveryMethod;
      pickupLocationId?: string | null;
    },
    actor?: User,
    ip?: string,
  ) {
    const [quote] = await tx
      .select()
      .from(quoteRequests)
      .where(
        and(
          eq(quoteRequests.companyId, companyId),
          eq(quoteRequests.id, quoteId),
          isNull(quoteRequests.deletedAt),
        ),
      )
      .for('update')
      .execute();

    if (!quote) throw new NotFoundException('Quote not found');
    if (quote.convertedOrderId) {
      throw new BadRequestException('Quote already converted');
    }

    const items = await tx
      .select()
      .from(quoteRequestItems)
      .where(
        and(
          eq(quoteRequestItems.quoteRequestId, quoteId),
          isNull(quoteRequestItems.deletedAt),
        ),
      )
      .orderBy(asc(quoteRequestItems.position))
      .execute();

    if (!items.length) throw new BadRequestException('Quote has no items');

    const fulfillmentModel = input.fulfillmentModel ?? 'stock_first';
    const origin = input.originInventoryLocationId;

    // ── stock_first: pre-check ALL items before creating anything ──
    if (fulfillmentModel === 'stock_first') {
      for (const it of items) {
        if (!it.variantId) continue;

        const [inv] = await tx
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
              eq(inventoryItems.productVariantId, it.variantId),
            ),
          )
          .execute();

        const sellable =
          Number(inv?.available ?? 0) -
          Number(inv?.reserved ?? 0) -
          Number(inv?.safetyStock ?? 0);

        if (sellable < Number(it.quantity)) {
          throw new BadRequestException(
            `Insufficient stock for "${it.nameSnapshot ?? it.variantId}". ` +
              `Required: ${it.quantity}, available: ${sellable}`,
          );
        }
      }
    }

    // How it reaches the customer, chosen in the convert dialog. A quote
    // with a delivery fee is a delivery: pickup and in-store orders carry
    // no fee, as on the order page.
    const chosenDelivery = input.deliveryMethodType ?? null;
    if (
      chosenDelivery &&
      chosenDelivery !== 'shipping' &&
      Number(quote.shippingMinor ?? 0) > 0
    ) {
      throw new BadRequestException(
        "This quote has a delivery fee, so it's a delivery. Take the fee off the quote to choose pickup or in store.",
      );
    }
    let pickup: { id: string; name: string } | undefined;
    if (chosenDelivery === 'pickup') {
      [pickup] = input.pickupLocationId
        ? await tx
            .select({ id: pickupLocations.id, name: pickupLocations.name })
            .from(pickupLocations)
            .where(
              and(
                eq(pickupLocations.companyId, companyId),
                eq(pickupLocations.storeId, quote.storeId),
                eq(pickupLocations.id, input.pickupLocationId),
                eq(pickupLocations.isActive, true),
              ),
            )
            .limit(1)
            .execute()
        : [];
      if (!pickup) {
        throw new BadRequestException(
          "Choose one of this store's pickup locations",
        );
      }
    }

    // Fall back to the quote's own linked customer when the caller
    // doesn't explicitly pass/override one at conversion time.
    const customerId = input.customerId ?? quote.customerId ?? null;

    // With a customer but no addresses, use the customer's saved defaults,
    // as attaching them on the order page does. The order page shows a
    // non-POS order's customer only through these addresses.
    const addresses =
      customerId && !input.shippingAddress && !input.billingAddress
        ? await this.customerDefaultOrderAddresses(tx, companyId, customerId)
        : {
            shippingAddress: input.shippingAddress ?? null,
            billingAddress: input.billingAddress ?? null,
          };

    const order = await this.manualOrdersService.createManualOrder(
      companyId,
      {
        storeId: quote.storeId,
        currency: input.currency,
        channel: input.channel ?? 'manual',
        customerId,
        shippingAddress: addresses.shippingAddress,
        billingAddress: addresses.billingAddress,
        originInventoryLocationId: origin,
        fulfillmentModel,
        skipDraft: input.skipDraft,

        // source linkage
        quoteRequestId: quote.id,
        sourceType: 'quote',

        // copy Zoho details from quote to order
        zohoOrganizationId: quote.zohoOrganizationId ?? null,
        zohoContactId: quote.zohoContactId ?? null,
        zohoEstimateId: quote.zohoEstimateId ?? null,
        zohoEstimateNumber: quote.zohoEstimateNumber ?? null,
        zohoEstimateStatus: quote.zohoEstimateStatus ?? null,
      },
      actor,
      ip,
      { tx },
    );

    // A line's own discount, taken off its unit price exactly as the
    // quote's totals take it (quoteTotals: per unit, rounded), so the
    // order's lines come to what the quote's did.
    const unitAfterDiscount = (it: (typeof items)[number]) =>
      Math.max(
        Number(it.unitPriceMinor ?? 0) -
          Math.round(Number(it.discountMinor ?? 0) / Number(it.quantity || 1)),
        0,
      );

    // addItem() handles stock_first reservation internally per item.
    // For payment_first it skips reservation — handled below after all items added.
    for (const it of items) {
      if (!it.variantId) {
        // Custom line (no product/variant behind it) — route to
        // order_custom_items instead of silently dropping it. Without
        // this, a custom quote line vanished entirely on conversion: it
        // never reached order_items, never became an order_custom_items
        // row, and so never appeared on the resulting invoice either.
        await this.manualOrdersService.addCustomItem(
          companyId,
          {
            orderId: order.id,
            storeId: quote.storeId,
            name: it.nameSnapshot?.trim() || 'Custom item',
            unitPrice: unitAfterDiscount(it),
            quantity: Number(it.quantity ?? 1),
            note: it.lineNote ?? null,
            currency: input.currency,
          },
          actor,
          ip,
          { tx },
        );
        continue;
      }

      // Carry the quoted price across. Without this, addItem falls back to the
      // variant's current catalogue price and any negotiated price on the
      // quote is silently lost on conversion.
      //
      // Note: despite the column name, unitPriceMinor holds MAJOR units
      // (naira), which is what addItem's unitPrice expects.
      const quotedUnitPrice =
        it.unitPriceMinor != null && Number(it.unitPriceMinor) > 0
          ? unitAfterDiscount(it)
          : undefined;

      await this.manualOrdersService.addItem(
        companyId,
        {
          orderId: order.id,
          variantId: it.variantId,
          quantity: it.quantity,
          name: it.nameSnapshot?.trim() ?? undefined,
          attributes: it.attributes ?? undefined,
          unitPrice: quotedUnitPrice,
        } as any,
        true,
        actor,
        ip,
        { tx },
      );
    }

    // payment_first orders never reserve stock at creation — stock is
    // checked later, at fulfillment. addItem() above already skips
    // reservation for non-stock_first orders.

    // The quote's own discount, shipping and adjustment. Conversion used
    // to drop them (and the tax), so the order, its invoice and the
    // payment asked for came to less than the quote the customer agreed
    // to. Quote amounts are whole naira; orders keep naira and kobo.
    //
    // Orders have no adjustment: one that adds goes on as its own
    // untaxed line; one that takes off joins the discount.
    const adjustment = Number(quote.adjustmentMinor ?? 0);
    if (adjustment > 0) {
      await this.manualOrdersService.addCustomItem(
        companyId,
        {
          orderId: order.id,
          storeId: quote.storeId,
          name: 'Adjustment',
          unitPrice: adjustment,
          quantity: 1,
          note: null,
          currency: input.currency,
        },
        actor,
        ip,
        { tx },
      );
    }
    const discount =
      Number(quote.discountMinor ?? 0) + (adjustment < 0 ? -adjustment : 0);
    const shipping = Number(quote.shippingMinor ?? 0);
    // The dialog's choice wins. Without one (the assistant), a delivery
    // fee means it's being delivered, as setting a fee on the order does;
    // otherwise the order keeps how it started (an address = Delivery).
    const delivery = chosenDelivery
      ? {
          deliveryMethodType: chosenDelivery,
          pickupLocationId: pickup?.id ?? null,
          // Same label the online checkout gives a pickup order.
          shippingMethodLabel: pickup ? `Pickup - ${pickup.name}` : null,
        }
      : shipping > 0
        ? {
            deliveryMethodType: sql`coalesce(${orders.deliveryMethodType}, 'shipping')`,
          }
        : null;
    if (discount > 0 || shipping > 0 || delivery) {
      await tx
        .update(orders)
        .set({
          ...(discount > 0 || shipping > 0
            ? {
                discountTotal: discount.toFixed(2),
                discountTotalMinor: Math.round(discount * 100),
                shippingTotal: shipping.toFixed(2),
                shippingTotalMinor: Math.round(shipping * 100),
              }
            : {}),
          ...(delivery ?? {}),
          updatedAt: new Date(),
        } as any)
        .where(and(eq(orders.companyId, companyId), eq(orders.id, order.id)))
        .execute();
    }

    // Now that items exist, create the invoice with its lines, as adding items
    // to a manual order does. This used to run only for "Ready to invoice"
    // (skipDraft), so a quote's draft order had no invoice even with
    // invoicing on. It does nothing when the company has invoicing off.
    await this.manualOrdersService.syncInvoiceAfterItems(companyId, order.id, {
      tx,
    });
    // With invoicing off there's no invoice to total the order: total it
    // here, each line taxed as the quote taxed it (quoteLineTaxes).
    await this.manualOrdersService.recalculateTotals(companyId, order.id, {
      tx,
    });

    await tx
      .update(quoteRequests)
      .set({
        convertedOrderId: order.id,
        status: 'converted',
        convertedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(quoteRequests.companyId, companyId),
          eq(quoteRequests.id, quoteId),
        ),
      )
      .execute();

    return { orderId: order.id, quote };
  }

  async convertToManualOrder(
    companyId: string,
    quoteId: string,
    input: {
      originInventoryLocationId: string;
      currency: string;
      fulfillmentModel?: 'stock_first' | 'payment_first'; // ← add this
      channel?: SalesChannel;
      shippingAddress?: any;
      billingAddress?: any;
      customerId?: string | null;
      skipDraft?: boolean;
      deliveryMethodType?: OrderDeliveryMethod;
      pickupLocationId?: string | null;
    },
    actor?: User,
    ip?: string,
  ) {
    const result = await this.db.transaction(async (tx) => {
      const res = await this.convertToManualOrderTx(
        tx,
        companyId,
        quoteId,
        input,
        actor,
        ip,
      );

      await this.bumpCompany(companyId);

      return { orderId: res.orderId, quote: res.quote };
    });

    // ✅ After transaction commits
    this.notifications
      .create({
        companyId,
        storeId: result.quote.storeId,
        type: 'new_order',
        title: 'Quote converted to order',
        body: `Quote ${(result.quote as any).quoteNumber ?? result.quote.id} has been converted to an order`,
        data: {
          quoteId,
          orderId: result.orderId,
          quoteNumber: (result.quote as any).quoteNumber ?? null,
        },
        channel: 'both',
      })
      .catch(console.error);

    this.events.emit('quote.converted', {
      companyId,
      storeId: result.quote.storeId,
      quoteId,
      orderId: result.orderId,
    });

    return { orderId: result.orderId };
  }

  async sendToZoho(
    companyId: string,
    quoteId: string,
    actor?: User,
    ip?: string,
  ) {
    return this.db.transaction(async (tx) => {
      const [quote] = await tx
        .select()
        .from(quoteRequests)
        .where(
          and(
            eq(quoteRequests.companyId, companyId),
            eq(quoteRequests.id, quoteId),
            isNull(quoteRequests.deletedAt),
          ),
        )
        .for('update')
        .execute();

      if (!quote) {
        throw new NotFoundException('Quote not found');
      }

      const zohoResult = await this.zohoBooks.upsertEstimateFromQuoteTx(
        tx,
        companyId,
        quoteId,
        actor,
        ip,
      );

      await this.bumpCompany(companyId);

      return {
        action: quote.zohoEstimateId ? 'synced' : 'created',
        quoteId,
        convertedOrderId: quote.convertedOrderId ?? null,
        ...zohoResult,
      };
    });
  }
}
