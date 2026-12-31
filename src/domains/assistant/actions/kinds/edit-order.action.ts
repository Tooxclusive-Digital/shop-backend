import { Inject, Injectable } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  orderCustomItems,
  orderItems,
  orders,
} from 'src/infrastructure/drizzle/schema';
import { ManualOrdersService } from 'src/domains/commerce/orders/manual-orders.service';
import { OrderEditsService } from 'src/domains/commerce/orders/order-edits.service';
import { LocationAccessService } from 'src/domains/iam/location-access/location-access.service';
import {
  ACTION_TOOL_PERMISSIONS,
  ActionActor,
  ActionKind,
  ActionRefused,
  ActionScope,
  PreviewRow,
  Prepared,
  isUuid,
  money,
  numberArg,
} from '../action.types';
import {
  canActOnOrder,
  findOrders,
  ordersRefError,
  statusLabel,
} from './orders-shared';
import { ProductLine, resolveLines } from './order-lines-shared';
import { DELIVERY_WORDS } from './delivery-shared';

// Where an order's items and discount can change here: before it's paid
// and before it's sent out. A paid order changes on the order page, which
// asks whether it will owe more or give store credit back.
const EDITABLE = ['draft', 'pending_payment', 'lay_buy'];

type LineChange =
  | {
      op: 'add';
      variantId: string;
      name: string;
      quantity: number;
      unitPrice: number;
      priceGiven: number | null;
    }
  | {
      op: 'set';
      itemId: string;
      name: string;
      beforeQty: number;
      beforePrice: number;
      quantity: number;
      unitPrice: number;
    }
  | {
      op: 'remove';
      itemId: string;
      variantId: string | null;
      name: string;
      beforeQty: number;
      beforePrice: number;
    };

type CustomChange =
  | { op: 'add'; name: string; quantity: number; unitPrice: number }
  | {
      op: 'set';
      itemId: string;
      name: string;
      beforeQty: number;
      beforePrice: number;
      quantity: number;
      unitPrice: number;
    }
  | {
      op: 'remove';
      itemId: string;
      name: string;
      beforeQty: number;
      beforePrice: number;
    };

type DiscountChange = {
  before: number;
  /** null takes the discount off. */
  to: { type: 'flat' | 'percent'; value: number } | null;
};

type EditParams = {
  orderId: string;
  orderNumber: string;
  currency: string;
  statusBefore: string;
  totalBefore: string;
  lines: LineChange[];
  custom: CustomChange[];
  discount: DiscountChange | null;
};

type OrderLine = {
  id: string;
  variantId: string | null;
  productId: string | null;
  name: string;
  quantity: number;
  unitPrice: number;
  itemType: string;
};
type CustomRow = {
  id: string;
  name: string;
  quantity: number;
  unitPrice: number;
};

const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/** The order's line the model means: by variant, product or name. */
function matchLine<T extends { name: string }>(
  rows: T[],
  name: string | null,
  by?: (r: T) => boolean,
): { row: T } | { ambiguous: T[] } | null {
  if (by) {
    const hits = rows.filter(by);
    if (hits.length === 1) return { row: hits[0] };
    if (hits.length > 1) return { ambiguous: hits };
  }
  if (!name) return null;
  const n = norm(name);
  if (!n) return null;
  const exact = rows.filter((r) => norm(r.name) === n);
  if (exact.length === 1) return { row: exact[0] };
  const near = rows.filter(
    (r) => norm(r.name).includes(n) || n.includes(norm(r.name)),
  );
  if (near.length === 1) return { row: near[0] };
  if (near.length > 1) return { ambiguous: near };
  return null;
}

const each = (qty: number, price: number, currency: string) =>
  `${qty} × ${money(price, currency)}`;

/**
 * Changes to an order that isn't paid or sent out yet: its items (add one,
 * change a quantity or an agreed price, take one off), its one-off lines
 * and its discount. Runs through the order page's own edits
 * (ManualOrdersService inside OrderEditsService.editWithinPaid), in one
 * transaction with the invoice following. Undo puts every line and the
 * discount back as they were, if nothing else changed the order since.
 */
@Injectable()
export class EditOrderAction implements ActionKind {
  readonly kind = 'edit_order';
  readonly entity = 'order';
  readonly permissions = ACTION_TOOL_PERMISSIONS.propose_edit_order;
  readonly undoable = true;

  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly manualOrders: ManualOrdersService,
    private readonly orderEdits: OrderEditsService,
    private readonly locationAccess: LocationAccessService,
  ) {}

  async prepare(
    args: Record<string, unknown>,
    scope: ActionScope,
  ): Promise<Prepared> {
    const ref = args.order ?? args.orderId;
    if (!ref) return { error: 'Which order? Pass order: its number or id.' };
    const { found, missing } = await findOrders(this.db, scope, [ref]);
    if (missing.length || !found.length) {
      return {
        error: ordersRefError(missing.length ? missing : [String(ref)]),
      };
    }
    const order = found[0];
    if (!(await canActOnOrder(this.locationAccess, scope, order))) {
      return {
        error: `${order.orderNumber} is at a location this person doesn't work at, so they can't change it.`,
      };
    }
    if (!EDITABLE.includes(order.status)) {
      return { error: this.notEditable(order.orderNumber, order.status) };
    }

    const [o] = await this.db
      .select({
        subtotal: orders.subtotal,
        discountTotal: orders.discountTotal,
        taxTotal: orders.taxTotal,
        total: orders.total,
        fulfillmentModel: orders.fulfillmentModel,
      })
      .from(orders)
      .where(eq(orders.id, order.id))
      .execute();
    const currency = order.currency;

    const lines: OrderLine[] = (
      await this.db
        .select({
          id: orderItems.id,
          variantId: orderItems.variantId,
          productId: orderItems.productId,
          name: orderItems.name,
          quantity: orderItems.quantity,
          unitPrice: orderItems.unitPrice,
          itemType: orderItems.itemType,
        })
        .from(orderItems)
        .where(
          and(
            eq(orderItems.companyId, scope.companyId),
            eq(orderItems.orderId, order.id),
          ),
        )
        .execute()
    ).map((l) => ({ ...l, unitPrice: Number(l.unitPrice) }));
    const customRows: CustomRow[] = (
      await this.db
        .select({
          id: orderCustomItems.id,
          name: orderCustomItems.name,
          quantity: orderCustomItems.quantity,
          unitPrice: orderCustomItems.unitPrice,
        })
        .from(orderCustomItems)
        .where(
          and(
            eq(orderCustomItems.companyId, scope.companyId),
            eq(orderCustomItems.orderId, order.id),
          ),
        )
        .execute()
    ).map((c) => ({ ...c, unitPrice: Number(c.unitPrice) }));

    const onOrder = () =>
      [...lines.map((l) => l.name), ...customRows.map((c) => c.name)].join(
        ', ',
      ) || 'none';

    // Items: existing lines by variant, product or name; new ones by id.
    const changes: LineChange[] = [];
    const toAdd: {
      variantId?: string;
      productId?: string;
      variant?: string;
      quantity: number;
      price?: number;
    }[] = [];
    const increases = new Map<string, number>();
    const itemsArg = Array.isArray(args.items) ? args.items : [];
    // A one-off line named among the items (Gift wrap) is handled as one.
    const extraCustom: Record<string, unknown>[] = [];
    for (const raw of itemsArg) {
      const i = (raw ?? {}) as Record<string, unknown>;
      const variantId = isUuid(i.variantId) ? String(i.variantId) : null;
      const productId = isUuid(i.productId) ? String(i.productId) : null;
      const name =
        typeof i.line === 'string'
          ? i.line
          : typeof i.name === 'string'
            ? i.name
            : null;
      const quantity = numberArg(i.quantity);
      const price = numberArg(i.price ?? i.unitPrice);
      if (
        quantity !== undefined &&
        (!Number.isInteger(quantity) || quantity < 0)
      ) {
        return {
          error: 'Quantities must be whole numbers (0 takes the line off).',
        };
      }
      if (price !== undefined && !(price > 0)) {
        return {
          error:
            'Prices must be above 0. For something given free, keep its price and give a discount instead.',
        };
      }
      const hit = matchLine(
        lines,
        name,
        variantId
          ? (l) => l.variantId === variantId
          : productId
            ? (l) => l.productId === productId
            : undefined,
      );
      if (hit && 'ambiguous' in hit) {
        return {
          error: `More than one line on ${order.orderNumber} matches: ${hit.ambiguous.map((l) => l.name).join(', ')}. Say which.`,
        };
      }
      if (hit) {
        const line = hit.row;
        if (line.itemType !== 'product') {
          return {
            error: `${line.name} is a booked service: it changes on its booking, not here.`,
          };
        }
        if (changes.some((c) => c.op !== 'add' && c.itemId === line.id)) {
          return { error: `${line.name} is named twice: one change per line.` };
        }
        if (quantity === 0) {
          changes.push({
            op: 'remove',
            itemId: line.id,
            variantId: line.variantId,
            name: line.name,
            beforeQty: line.quantity,
            beforePrice: line.unitPrice,
          });
          continue;
        }
        const nextQty = quantity ?? line.quantity;
        const nextPrice = price ?? line.unitPrice;
        if (nextQty === line.quantity && nextPrice === line.unitPrice) continue;
        if (nextQty > line.quantity && line.variantId) {
          increases.set(line.variantId, nextQty - line.quantity);
        }
        changes.push({
          op: 'set',
          itemId: line.id,
          name: line.name,
          beforeQty: line.quantity,
          beforePrice: line.unitPrice,
          quantity: nextQty,
          unitPrice: nextPrice,
        });
        continue;
      }
      if (!variantId && !productId) {
        const oneOff = name ? matchLine(customRows, name) : null;
        if (oneOff && 'row' in oneOff) {
          extraCustom.push({ name: oneOff.row.name, quantity, price });
          continue;
        }
        return {
          error: `No line "${String(name ?? '').slice(0, 60)}" on ${order.orderNumber} (it has: ${onOrder()}). To add a product, look it up with get_products and pass its variantId.`,
        };
      }
      if (quantity === 0) {
        return {
          error: `That product isn't on ${order.orderNumber}, so there's nothing to take off. It has: ${onOrder()}.`,
        };
      }
      toAdd.push({
        ...(variantId ? { variantId } : { productId: productId! }),
        ...(typeof i.variant === 'string' ? { variant: i.variant } : {}),
        quantity: quantity ?? 1,
        ...(price !== undefined ? { price } : {}),
      });
    }

    // New products, priced and checked for stock as the New order page
    // does; and stock for the extra units on lines that grow.
    const stockFirst = o?.fulfillmentModel !== 'payment_first';
    const location = order.originInventoryLocationId;
    if (toAdd.length) {
      const resolved = await resolveLines(this.db, scope, toAdd, [], location);
      if ('error' in resolved) return resolved;
      for (const l of resolved.lines as ProductLine[]) {
        const already = lines.find((x) => x.variantId === l.variantId);
        if (already) {
          return {
            error: `${already.name} is already on ${order.orderNumber} (${already.quantity}). To change it, pass its new quantity.`,
          };
        }
        if (stockFirst && l.sellable !== null && l.quantity > l.sellable) {
          return {
            error: `Not enough ${l.name} at the order's location: ${l.sellable} free, ${l.quantity} wanted. Ask whether to take fewer.`,
          };
        }
        changes.push({
          op: 'add',
          variantId: l.variantId,
          name: l.variantLabel ? `${l.name} - ${l.variantLabel}` : l.name,
          quantity: l.quantity,
          unitPrice: l.unitPrice,
          priceGiven: l.priceGiven,
        });
      }
    }
    if (stockFirst && increases.size && location) {
      const resolved = await resolveLines(
        this.db,
        scope,
        [...increases.keys()].map((variantId) => ({ variantId, quantity: 1 })),
        [],
        location,
      );
      if ('error' in resolved) return resolved;
      for (const l of resolved.lines as ProductLine[]) {
        const extra = increases.get(l.variantId) ?? 0;
        if (l.sellable !== null && extra > l.sellable) {
          return {
            error: `Not enough ${l.name} at the order's location for ${extra} more: ${l.sellable} free. Ask whether to take fewer.`,
          };
        }
      }
    }

    // One-off lines, by name.
    const custom: CustomChange[] = [];
    const customArg = [
      ...(Array.isArray(args.customItems) ? args.customItems : []),
      ...extraCustom,
    ];
    for (const raw of customArg) {
      const c = (raw ?? {}) as Record<string, unknown>;
      const name =
        typeof c.name === 'string' ? c.name.trim().slice(0, 200) : '';
      const quantity = numberArg(c.quantity);
      const price = numberArg(c.price ?? c.unitPrice);
      if (!name) return { error: 'Each one-off line needs its name.' };
      if (
        quantity !== undefined &&
        (!Number.isInteger(quantity) || quantity < 0)
      ) {
        return {
          error: 'Quantities must be whole numbers (0 takes the line off).',
        };
      }
      if (
        /\bdiscount\b|\boff\b/i.test(name) ||
        (price !== undefined && price < 0)
      ) {
        return {
          error:
            "A discount isn't a one-off line: pass discount, as amount (5000) or percent (10).",
        };
      }
      const hit = matchLine(customRows, name);
      if (hit && 'ambiguous' in hit) {
        return {
          error: `More than one one-off line matches "${name}": ${hit.ambiguous.map((r) => r.name).join(', ')}.`,
        };
      }
      if (!hit && DELIVERY_WORDS.test(name)) {
        // "Free delivery" adds nothing; a charge is the delivery fee.
        if (!price || quantity === 0) continue;
        return {
          error:
            "A delivery charge is the order's delivery fee, not a one-off line: use propose_order_delivery with the fee.",
        };
      }
      if (price !== undefined && !(price > 0)) {
        return { error: 'A one-off line needs a price above 0.' };
      }
      if (hit) {
        const row = hit.row;
        if (quantity === 0) {
          custom.push({
            op: 'remove',
            itemId: row.id,
            name: row.name,
            beforeQty: row.quantity,
            beforePrice: row.unitPrice,
          });
          continue;
        }
        const nextQty = quantity ?? row.quantity;
        const nextPrice = price ?? row.unitPrice;
        if (nextQty === row.quantity && nextPrice === row.unitPrice) continue;
        custom.push({
          op: 'set',
          itemId: row.id,
          name: row.name,
          beforeQty: row.quantity,
          beforePrice: row.unitPrice,
          quantity: nextQty,
          unitPrice: nextPrice,
        });
        continue;
      }
      if (quantity === 0) {
        return {
          error: `No one-off line "${name}" on ${order.orderNumber} (it has: ${onOrder()}).`,
        };
      }
      if (price === undefined) {
        return {
          error: `What's the price of "${name}"? Ask before adding it.`,
        };
      }
      custom.push({
        op: 'add',
        name,
        quantity: quantity ?? 1,
        unitPrice: price,
      });
    }

    // The subtotal once the lines change, for the discount and the card.
    const subtotalBefore = Number(o?.subtotal ?? 0);
    const delta =
      changes.reduce(
        (s, c) =>
          s +
          (c.op === 'add'
            ? c.quantity * c.unitPrice
            : c.op === 'set'
              ? c.quantity * c.unitPrice - c.beforeQty * c.beforePrice
              : -c.beforeQty * c.beforePrice),
        0,
      ) +
      custom.reduce(
        (s, c) =>
          s +
          (c.op === 'add'
            ? c.quantity * c.unitPrice
            : c.op === 'set'
              ? c.quantity * c.unitPrice - c.beforeQty * c.beforePrice
              : -c.beforeQty * c.beforePrice),
        0,
      );
    const subtotalAfter = Math.round((subtotalBefore + delta) * 100) / 100;
    const leftLines =
      lines.length -
      changes.filter((c) => c.op === 'remove').length +
      changes.filter((c) => c.op === 'add').length +
      customRows.length -
      custom.filter((c) => c.op === 'remove').length +
      custom.filter((c) => c.op === 'add').length;
    if (leftLines <= 0) {
      return {
        error:
          order.status === 'draft'
            ? `That would leave ${order.orderNumber} with nothing on it. To drop a draft, delete it on the order page.`
            : `That would leave ${order.orderNumber} with nothing on it. To drop the whole order, cancel it instead.`,
      };
    }

    // Discount: a percentage of the subtotal, an amount, or off.
    const discountBefore = Number(o?.discountTotal ?? 0);
    let discount: DiscountChange | null = null;
    let discountAfter = discountBefore;
    if (args.discount && typeof args.discount === 'object') {
      const d = args.discount as Record<string, unknown>;
      const percent = numberArg(d.percent);
      const amount = numberArg(d.amount);
      if (d.remove === true || percent === 0 || amount === 0) {
        if (discountBefore > 0) {
          discount = { before: discountBefore, to: null };
          discountAfter = 0;
        }
      } else if (percent !== undefined) {
        if (!(percent > 0 && percent <= 100)) {
          return { error: 'A discount percentage is between 1 and 100.' };
        }
        discount = {
          before: discountBefore,
          to: { type: 'percent', value: percent },
        };
        discountAfter = Math.round(subtotalAfter * percent) / 100;
      } else if (amount !== undefined) {
        if (!(amount > 0)) return { error: 'A discount must be above 0.' };
        if (amount > subtotalAfter) {
          return {
            error: `A ${money(amount, currency)} discount is more than the items come to (${money(subtotalAfter, currency)}).`,
          };
        }
        discount = {
          before: discountBefore,
          to: { type: 'flat', value: amount },
        };
        discountAfter = amount;
      } else {
        return {
          error:
            'Pass the discount as percent (e.g. 10) or amount (₦), or remove: true.',
        };
      }
    }
    if (discountAfter > subtotalAfter) {
      return {
        error: `The ${money(discountAfter, currency)} discount would be more than the items come to (${money(subtotalAfter, currency)}). Lower or remove the discount too.`,
      };
    }

    // Held to what's been paid, as the order page is: it can't drop below
    // it here (that's store credit or a refund, on the order page).
    const paid =
      (await this.orderEdits.paidTowardOrderInTx(
        this.db,
        scope.companyId,
        order.id,
      )) / 100;
    const totalBefore = Number(o?.total ?? 0);
    const totalAfter =
      Math.round(
        (totalBefore +
          (subtotalAfter - subtotalBefore) -
          (discountAfter - discountBefore)) *
          100,
      ) / 100;
    if (paid > 0 && totalAfter < paid - 0.005) {
      return {
        error: `${order.orderNumber} already has ${money(paid, currency)} paid, and this would take it to ${money(totalAfter, currency)}. Taking an order below what's been paid is done on the order page, where the difference goes to store credit or a refund.`,
      };
    }

    if (!changes.length && !custom.length && !discount) {
      return {
        error: `Nothing to change on ${order.orderNumber}: pass items (with their new quantity or price, 0 to take one off), customItems or discount, different from what it has (${onOrder()}).`,
      };
    }

    const rows: PreviewRow[] = [];
    const href = `/sales/orders/${order.id}`;
    for (const c of changes) {
      rows.push({
        label: c.name,
        before:
          c.op === 'add' ? '—' : each(c.beforeQty, c.beforePrice, currency),
        after:
          c.op === 'remove'
            ? 'Taken off'
            : each(c.quantity, c.unitPrice, currency),
        href,
      });
    }
    for (const c of custom) {
      rows.push({
        label: c.name,
        before:
          c.op === 'add' ? '—' : each(c.beforeQty, c.beforePrice, currency),
        after:
          c.op === 'remove'
            ? 'Taken off'
            : each(c.quantity, c.unitPrice, currency),
        href,
      });
    }
    if (subtotalAfter !== subtotalBefore) {
      rows.push({
        label: 'Items total',
        before: money(subtotalBefore, currency),
        after: money(subtotalAfter, currency),
      });
    }
    if (discount) {
      rows.push({
        label: 'Discount',
        before: discountBefore ? money(discountBefore, currency) : '—',
        after: discount.to
          ? discount.to.type === 'percent'
            ? `${discount.to.value}% · ${money(discountAfter, currency)}`
            : money(discountAfter, currency)
          : 'None',
      });
    }

    if (totalAfter !== totalBefore && !Number(o?.taxTotal ?? 0)) {
      rows.push({
        label: 'Order total',
        before: money(totalBefore, currency),
        after: money(totalAfter, currency),
      });
    }

    const warnings: string[] = [];
    if (paid > 0) {
      warnings.push(
        `${money(paid, currency)} is already paid on ${order.orderNumber}; it will owe ${money(Math.max(totalAfter - paid, 0), currency)}.`,
      );
    }
    if (Number(o?.taxTotal ?? 0)) {
      warnings.push('Tax is worked out again for the new items.');
    }
    if (!discount && discountBefore > 0 && subtotalAfter !== subtotalBefore) {
      warnings.push(
        `The ${money(discountBefore, currency)} discount stays as it is.`,
      );
    }
    const priced = changes.filter(
      (c) =>
        (c.op === 'add' && c.priceGiven !== null) ||
        (c.op === 'set' && c.unitPrice !== c.beforePrice),
    );
    if (priced.length) {
      warnings.push(
        `Agreed prices on ${priced.map((c) => c.name).join(', ')}.`,
      );
    }

    return {
      title: `Change ${order.orderNumber}`,
      params: {
        orderId: order.id,
        orderNumber: order.orderNumber,
        currency,
        statusBefore: order.status,
        totalBefore: String(o?.total ?? ''),
        lines: changes,
        custom,
        discount,
      } satisfies EditParams,
      preview: {
        summary: [
          order.customerName,
          `${changes.length + custom.length + (discount ? 1 : 0)} change${changes.length + custom.length + (discount ? 1 : 0) === 1 ? '' : 's'}`,
        ]
          .filter(Boolean)
          .join(' · '),
        rows,
        warnings,
      },
    };
  }

  private notEditable(orderNumber: string, status: string) {
    if (status === 'paid') {
      return `${orderNumber} is paid, so its items and discount change on the order page, where it asks whether the customer will owe more or get store credit.`;
    }
    if (status === 'awaiting_dispatch') {
      return `${orderNumber} has been sent to the warehouse. Cancel the dispatch on the order page first, then its items can change.`;
    }
    return `${orderNumber} is ${statusLabel(status)}, so its items can't change here.`;
  }

  /** The order as the card found it, or a refusal. */
  private async recheck(
    p: EditParams,
    scope: { companyId: string; storeId: string },
    actor: ActionActor,
    total: string,
  ) {
    const { found } = await findOrders(this.db, scope, [p.orderId]);
    const order = found[0];
    if (!order) throw new ActionRefused(`${p.orderNumber} no longer exists.`);
    if (
      !(await canActOnOrder(
        this.locationAccess,
        { userId: actor.user.id, permissions: actor.user.permissions },
        order,
      ))
    ) {
      throw new ActionRefused(
        `${p.orderNumber} is at a location you don't work at.`,
      );
    }
    if (order.status !== p.statusBefore || String(order.total) !== total) {
      throw new ActionRefused(
        `${p.orderNumber} changed since this card was made, so nothing was changed. Ask again for a fresh card.`,
      );
    }
    return order;
  }

  async apply(
    params: Record<string, unknown>,
    scope: { companyId: string; storeId: string },
    actor: ActionActor,
  ) {
    const p = params as EditParams;
    await this.recheck(p, scope, actor, p.totalBefore);
    const user = actor.user;
    const ip = actor.ip;
    const companyId = scope.companyId;

    const { result } = await this.orderEdits.editWithinPaid(
      companyId,
      p.orderId,
      user,
      async (tx, ctx) => {
        const opts = { tx, ...ctx };
        const added: string[] = [];
        const addedCustom: string[] = [];
        for (const c of p.lines) {
          if (c.op === 'set') {
            await this.manualOrders.updateItem(
              companyId,
              {
                orderId: p.orderId,
                itemId: c.itemId,
                ...(c.quantity !== c.beforeQty ? { quantity: c.quantity } : {}),
                ...(c.unitPrice !== c.beforePrice
                  ? { unitPrice: c.unitPrice }
                  : {}),
              } as never,
              user,
              ip,
              opts,
            );
          } else if (c.op === 'remove') {
            await this.manualOrders.removeItem(
              companyId,
              p.orderId,
              c.itemId,
              user,
              ip,
              opts,
            );
          } else {
            const item = (await this.manualOrders.addItem(
              companyId,
              {
                orderId: p.orderId,
                variantId: c.variantId,
                quantity: c.quantity,
                ...(c.priceGiven !== null ? { unitPrice: c.priceGiven } : {}),
              },
              false,
              user,
              ip,
              opts,
            )) as { id?: string } | undefined;
            if (item?.id) added.push(item.id);
          }
        }
        for (const c of p.custom) {
          if (c.op === 'set') {
            await this.manualOrders.updateCustomItem(
              companyId,
              {
                orderId: p.orderId,
                itemId: c.itemId,
                quantity: c.quantity,
                unitPrice: c.unitPrice,
              } as never,
              user,
              ip,
              opts,
            );
          } else if (c.op === 'remove') {
            await this.manualOrders.removeCustomItem(
              companyId,
              p.orderId,
              c.itemId,
              user,
              ip,
              opts,
            );
          } else {
            const row = (await this.manualOrders.addCustomItem(
              companyId,
              {
                orderId: p.orderId,
                name: c.name,
                unitPrice: c.unitPrice,
                quantity: c.quantity,
              } as never,
              user,
              ip,
              opts,
            )) as { id?: string } | undefined;
            if (row?.id) addedCustom.push(row.id);
          }
        }
        if (p.discount?.to) {
          await this.manualOrders.applyDiscount(
            companyId,
            p.orderId,
            p.discount.to,
            user,
            ip,
            { tx },
          );
        }
        return { added, addedCustom };
      },
    );
    if (p.discount && !p.discount.to) {
      await this.manualOrders.removeDiscount(companyId, p.orderId, user, ip);
      await this.manualOrders.syncInvoiceAfterItems(companyId, p.orderId, {
        actorUserId: user.id,
      });
    }

    const [after] = await this.db
      .select({ total: orders.total })
      .from(orders)
      .where(and(eq(orders.companyId, companyId), eq(orders.id, p.orderId)))
      .execute();
    return {
      orderId: p.orderId,
      totalAfter: String(after?.total ?? ''),
      added: result.added,
      addedCustom: result.addedCustom,
    };
  }

  async undo(
    params: Record<string, unknown>,
    result: Record<string, unknown>,
    scope: { companyId: string; storeId: string },
    actor: ActionActor,
  ) {
    const p = params as EditParams;
    await this.recheck(p, scope, actor, String(result.totalAfter ?? ''));
    const user = actor.user;
    const ip = actor.ip;
    const companyId = scope.companyId;
    const added = (result.added as string[] | undefined) ?? [];
    const addedCustom = (result.addedCustom as string[] | undefined) ?? [];

    await this.orderEdits.editWithinPaid(
      companyId,
      p.orderId,
      user,
      async (tx, ctx) => {
        const opts = { tx, ...ctx };
        for (const id of added) {
          await this.manualOrders.removeItem(
            companyId,
            p.orderId,
            id,
            user,
            ip,
            opts,
          );
        }
        for (const id of addedCustom) {
          await this.manualOrders.removeCustomItem(
            companyId,
            p.orderId,
            id,
            user,
            ip,
            opts,
          );
        }
        for (const c of p.lines) {
          if (c.op === 'set') {
            await this.manualOrders.updateItem(
              companyId,
              {
                orderId: p.orderId,
                itemId: c.itemId,
                ...(c.quantity !== c.beforeQty
                  ? { quantity: c.beforeQty }
                  : {}),
                ...(c.unitPrice !== c.beforePrice
                  ? { unitPrice: c.beforePrice }
                  : {}),
              } as never,
              user,
              ip,
              opts,
            );
          } else if (c.op === 'remove' && c.variantId) {
            await this.manualOrders.addItem(
              companyId,
              {
                orderId: p.orderId,
                variantId: c.variantId,
                quantity: c.beforeQty,
                unitPrice: c.beforePrice,
              },
              false,
              user,
              ip,
              opts,
            );
          }
        }
        for (const c of p.custom) {
          if (c.op === 'set') {
            await this.manualOrders.updateCustomItem(
              companyId,
              {
                orderId: p.orderId,
                itemId: c.itemId,
                quantity: c.beforeQty,
                unitPrice: c.beforePrice,
              } as never,
              user,
              ip,
              opts,
            );
          } else if (c.op === 'remove') {
            await this.manualOrders.addCustomItem(
              companyId,
              {
                orderId: p.orderId,
                name: c.name,
                unitPrice: c.beforePrice,
                quantity: c.beforeQty,
              } as never,
              user,
              ip,
              opts,
            );
          }
        }
        if (p.discount && p.discount.before > 0) {
          await this.manualOrders.applyDiscount(
            companyId,
            p.orderId,
            { type: 'flat', value: p.discount.before },
            user,
            ip,
            { tx },
          );
        }
        return null;
      },
    );
    if (p.discount && p.discount.before === 0) {
      await this.manualOrders.removeDiscount(companyId, p.orderId, user, ip);
      await this.manualOrders.syncInvoiceAfterItems(companyId, p.orderId, {
        actorUserId: user.id,
      });
    }
    return {
      restored: p.lines.length + p.custom.length + (p.discount ? 1 : 0),
      skipped: 0,
    };
  }
}
