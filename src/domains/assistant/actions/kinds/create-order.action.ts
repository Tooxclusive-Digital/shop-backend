import { Inject, Injectable } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { orders, payments } from 'src/infrastructure/drizzle/schema';
import { ManualOrdersService } from 'src/domains/commerce/orders/manual-orders.service';
import { ProductsService } from 'src/domains/catalog/services/products.service';
import { LocationAccessService } from 'src/domains/iam/location-access/location-access.service';
import { SALES_CHANNELS } from 'src/domains/commerce/orders/input/sales-channel.type';
import { pickLocation } from './locations';
import {
  ACTION_TOOL_PERMISSIONS,
  ActionActor,
  ActionKind,
  ActionRefused,
  ActionScope,
  Prepared,
  isUuid,
  money,
} from '../action.types';
import {
  CustomLine,
  Line,
  OrderCustomer,
  ProductLine,
  customerForOrder,
  defaultFulfilmentModel,
  lineRows,
  resolveLines,
  shortLines,
} from './order-lines-shared';

// How a merchant names a channel, to the order's channel.
const CHANNEL_WORDS: Record<string, string> = {
  whatsapp: 'whatsapp',
  instagram: 'instagram',
  ig: 'instagram',
  facebook: 'facebook',
  fb: 'facebook',
  tiktok: 'tiktok',
  'walk-in': 'pos',
  walkin: 'pos',
  'in store': 'pos',
  shop: 'pos',
  phone: 'manual',
  call: 'manual',
  manual: 'manual',
  chowdeck: 'chowdeck',
  glovo: 'glovo',
  jumia: 'jumia',
  konga: 'konga',
  amazon: 'amazon',
};
const CHANNEL_LABEL: Record<string, string> = {
  manual: 'Manual',
  pos: 'Walk-in',
  whatsapp: 'WhatsApp',
  instagram: 'Instagram',
  facebook: 'Facebook',
  tiktok: 'TikTok',
  chowdeck: 'Chowdeck',
  glovo: 'Glovo',
  jumia: 'Jumia',
  konga: 'Konga',
  amazon: 'Amazon',
};

type OrderParams = {
  customerId: string | null;
  customerName: string | null;
  locationId: string;
  locationName: string;
  channel: string;
  currency: string;
  fulfillmentModel: 'stock_first' | 'payment_first';
  lines: Line[];
  shippingAddress: OrderCustomer['shippingAddress'];
  billingAddress: OrderCustomer['billingAddress'];
};

/**
 * A manual order (WhatsApp, Instagram, a phone call, a walk-in): who for,
 * the items and quantities (and a price where agreed), one-off lines, the
 * channel, and the location it's fulfilled from. Made as the New order
 * page makes it: a Draft, Stock First reserving the stock as items go in
 * (Payment First on Enterprise), the customer's saved addresses, and the
 * invoice synced to the items. Runs through
 * ManualOrdersService.createManualOrder and syncInvoiceAfterItems. Undo
 * deletes the draft again, while nothing has been paid on it.
 */
@Injectable()
export class CreateOrderAction implements ActionKind {
  readonly kind = 'create_order';
  readonly entity = 'order';
  readonly permissions = ACTION_TOOL_PERMISSIONS.propose_create_order;
  readonly undoable = true;

  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly manualOrders: ManualOrdersService,
    private readonly products: ProductsService,
    private readonly locationAccess: LocationAccessService,
  ) {}

  async prepare(
    args: Record<string, unknown>,
    scope: ActionScope,
  ): Promise<Prepared> {
    let customer: OrderCustomer | null = null;
    if (
      args.customerId !== undefined &&
      args.customerId !== null &&
      args.customerId !== ''
    ) {
      if (!isUuid(args.customerId)) {
        return {
          error: `"${String(args.customerId).slice(0, 60)}" isn't a customer id. Look the customer up with find_customers (or add them first); never make one up.`,
        };
      }
      customer = await customerForOrder(
        this.db,
        scope,
        String(args.customerId),
      );
      if (!customer) return { error: "That customer isn't in this store." };
    }

    const location = await pickLocation(
      this.db,
      this.locationAccess,
      args.locationId,
      scope,
    );
    if ('error' in location) {
      return {
        error: location.error.replace(
          'change stock at their own locations',
          'make orders from their own locations',
        ),
      };
    }

    const resolved = await resolveLines(
      this.db,
      scope,
      args.items,
      args.customItems,
      location.id,
    );
    if ('error' in resolved) return resolved;
    const lines = resolved.lines;

    const word = String(args.channel ?? '')
      .trim()
      .toLowerCase();
    const channel =
      CHANNEL_WORDS[word] ??
      ((SALES_CHANNELS as readonly string[]).includes(word) ? word : 'manual');

    const fulfillmentModel = await defaultFulfilmentModel(
      this.db,
      scope.companyId,
    );
    const currency = await this.products.getStoreCurrency(scope.storeId);

    const short = shortLines(lines);
    if (fulfillmentModel === 'stock_first' && short.length) {
      return {
        error: `Not enough stock at ${location.name}: ${short
          .map((l) => `${l.name} (${l.sellable} free, ${l.quantity} wanted)`)
          .join(
            ', ',
          )}. Ask whether to take fewer or send it from another location.`,
      };
    }

    const { rows, subtotal } = lineRows(lines, currency);
    const warnings: string[] = [];
    if (!customer)
      warnings.push('No customer on it: add one on the order page if needed.');
    else if (!customer.shippingAddress) {
      warnings.push(
        `${customer.displayName} has no saved address: add one on the order if it's for delivery.`,
      );
    }
    if (fulfillmentModel === 'payment_first' && short.length) {
      warnings.push(
        `Short at ${location.name} for now: ${short.map((l) => l.name).join(', ')}. Payment First takes the stock when it's sent.`,
      );
    }
    const priced = lines.filter(
      (l): l is ProductLine => l.kind === 'product' && l.priceGiven !== null,
    );
    if (priced.length) {
      warnings.push(
        `Agreed prices on ${priced.map((l) => l.name).join(', ')}.`,
      );
    }

    return {
      title: `New order${customer ? ` for ${customer.displayName}` : ''}`,
      params: {
        customerId: customer?.id ?? null,
        customerName: customer?.displayName ?? null,
        locationId: location.id,
        locationName: location.name,
        channel,
        currency,
        fulfillmentModel,
        lines,
        shippingAddress: customer?.shippingAddress ?? null,
        billingAddress: customer?.billingAddress ?? null,
      } satisfies OrderParams,
      preview: {
        summary: `${CHANNEL_LABEL[channel] ?? channel} · from ${location.name} · ${money(subtotal, currency)} before tax and delivery`,
        rows: [
          ...(customer
            ? [{ label: 'Customer', before: '—', after: customer.displayName }]
            : []),
          ...(customer?.addressLine
            ? [
                {
                  label: 'Deliver to',
                  before: '—',
                  after: customer.addressLine,
                },
              ]
            : []),
          ...rows,
        ],
        warnings,
      },
    };
  }

  async apply(
    params: Record<string, unknown>,
    scope: { companyId: string; storeId: string },
    actor: ActionActor,
  ) {
    const p = params as OrderParams;
    await this.locationAccess.assertCanActAt(
      actor.user,
      actor.userAgent,
      p.locationId,
    );
    const order = await this.manualOrders.createManualOrder(
      scope.companyId,
      {
        storeId: scope.storeId,
        currency: p.currency,
        channel: p.channel as never,
        fulfillmentModel: p.fulfillmentModel,
        originInventoryLocationId: p.locationId,
        customerId: p.customerId,
        shippingAddress: p.shippingAddress,
        billingAddress: p.billingAddress,
        items: p.lines
          .filter((l): l is ProductLine => l.kind === 'product')
          .map((l) => ({
            variantId: l.variantId,
            quantity: l.quantity,
            ...(l.priceGiven !== null ? { unitPrice: l.priceGiven } : {}),
          })),
        customItems: p.lines
          .filter((l): l is CustomLine => l.kind === 'custom')
          .map((l) => ({
            name: l.name,
            quantity: l.quantity,
            unitPrice: l.unitPrice,
          })),
      } as never,
      actor.user,
      actor.ip,
    );
    // As the create endpoint does once items are in: the invoice follows.
    await this.manualOrders.syncInvoiceAfterItems(scope.companyId, order.id);
    return {
      orderId: order.id,
      orderNumber: order.orderNumber,
      notice: `Made ${order.orderNumber}: open it to record a payment or send it out.`,
    };
  }

  async undo(
    _params: Record<string, unknown>,
    result: Record<string, unknown>,
    scope: { companyId: string; storeId: string },
    actor: ActionActor,
  ) {
    const orderId = String(result.orderId ?? '');
    const [order] = await this.db
      .select({ status: orders.status, orderNumber: orders.orderNumber })
      .from(orders)
      .where(and(eq(orders.companyId, scope.companyId), eq(orders.id, orderId)))
      .limit(1)
      .execute();
    if (!order) throw new ActionRefused('That order no longer exists.');
    if (order.status !== 'draft' && order.status !== 'pending_payment') {
      throw new ActionRefused(
        `${order.orderNumber} has moved on (${order.status.replace(/_/g, ' ')}), so it stays. Cancel it on the order page if you need to.`,
      );
    }
    const [paid] = await this.db
      .select({ id: payments.id })
      .from(payments)
      .where(
        and(
          eq(payments.companyId, scope.companyId),
          eq(payments.orderId, orderId),
          eq(payments.status, 'succeeded'),
        ),
      )
      .limit(1)
      .execute();
    if (paid) {
      throw new ActionRefused(
        `${order.orderNumber} has a payment on it, so it stays. Cancel and refund it on the order page if you need to.`,
      );
    }
    await this.manualOrders.deleteManualOrder(
      scope.companyId,
      orderId,
      actor.user,
      actor.ip,
    );
    return { restored: 1, skipped: 0 };
  }
}
