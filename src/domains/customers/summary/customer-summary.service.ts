import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  customers,
  deals,
  invoices,
  orderItems,
  orders,
  payments,
  pipelineStages,
  products,
} from 'src/infrastructure/drizzle/schema';
import { User } from 'src/domains/iam/types/user.type';
import { DealAccessService } from 'src/domains/pipeline/deal-access.service';

// Orders that count as money the customer has spent, as on a deal page
// (deals.service customerStats).
const SPENT_ORDER_STATUSES = [
  'paid',
  'awaiting_dispatch',
  'fulfilled',
  'partially_refunded',
];

// Orders that happened: not a draft, not cancelled.
const REAL_ORDER = sql`${orders.status} not in ('draft', 'cancelled')`;

/** Which parts of the summary this person may see, by their role. */
export function summarySections(permissions: string[]) {
  const has = (p: string) => permissions.includes(p);
  return {
    orders: has('orders.read'),
    invoices: has('billing.invoices.read'),
    payments: has('payments.read') || has('billing.payments.read'),
    deals: has('deals.read'),
  };
}

/**
 * Everything the customer page shows beyond the customer's own details
 * (docs: the page's "summary + ledger" design): their orders and where
 * they came from, what they buy most, what they owe, their latest
 * payments and the deal that's next. One request, so the page loads in
 * one go.
 *
 * Each part comes only to a role that may read it elsewhere (orders,
 * invoices, payments, deals): a part left out is null, and the page
 * leaves its card out. Amounts are in minor units; order totals and line
 * totals are stored in naira and converted here.
 */
@Injectable()
export class CustomerSummaryService {
  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly dealAccess: DealAccessService,
  ) {}

  async summary(actor: User, customerId: string) {
    const [customer] = await this.db
      .select({ id: customers.id })
      .from(customers)
      .where(
        and(
          eq(customers.id, customerId),
          eq(customers.companyId, actor.companyId),
        ),
      )
      .limit(1)
      .execute();
    if (!customer) throw new NotFoundException('Customer not found');

    const can = summarySections(actor.permissions ?? []);
    const [ordersPart, invoicesPart, paymentsPart, dealPart] =
      await Promise.all([
        can.orders ? this.orders(actor.companyId, customerId) : null,
        can.invoices ? this.invoices(actor.companyId, customerId) : null,
        can.payments ? this.payments(actor.companyId, customerId) : null,
        can.deals ? this.nextDeal(actor, customerId) : null,
      ]);

    return {
      orders: ordersPart,
      invoices: invoicesPart,
      payments: paymentsPart,
      // undefined: may not see deals; null: none open.
      deal: can.deals ? dealPart : undefined,
    };
  }

  private orderWhere(companyId: string, customerId: string) {
    return and(
      eq(orders.companyId, companyId),
      eq(orders.customerId, customerId),
      REAL_ORDER,
    );
  }

  private async orders(companyId: string, customerId: string) {
    const where = this.orderWhere(companyId, customerId);
    const [totals, recent, channels, topProducts] = await Promise.all([
      this.db
        .select({
          count: sql<number>`count(*)::int`,
          spentCount: sql<number>`(count(*) filter (where ${inArray(orders.status, SPENT_ORDER_STATUSES)}))::int`,
          spentMinor: sql<string>`coalesce(round(sum(${orders.total}) filter (where ${inArray(orders.status, SPENT_ORDER_STATUSES)}) * 100), 0)`,
          lastOrderAt: sql<Date | null>`max(${orders.createdAt})`,
          currency: sql<
            string | null
          >`(array_agg(${orders.currency} order by ${orders.createdAt} desc))[1]`,
        })
        .from(orders)
        .where(where)
        .execute()
        .then((r) => r[0]),
      this.db
        .select({
          id: orders.id,
          orderNumber: orders.orderNumber,
          channel: orders.channel,
          status: orders.status,
          total: orders.total,
          currency: orders.currency,
          createdAt: orders.createdAt,
        })
        .from(orders)
        .where(where)
        .orderBy(desc(orders.createdAt))
        .limit(5)
        .execute(),
      this.db
        .select({
          channel: orders.channel,
          count: sql<number>`count(*)::int`,
          revenueMinor: sql<string>`coalesce(round(sum(${orders.total}) * 100), 0)`,
        })
        .from(orders)
        .where(where)
        .groupBy(orders.channel)
        .orderBy(desc(sql`count(*)`))
        .execute(),
      this.db
        .select({
          productId: orderItems.productId,
          name: sql<string>`coalesce(max(${products.name}), max(${orderItems.name}))`,
          quantity: sql<number>`sum(${orderItems.quantity})::int`,
          revenueMinor: sql<string>`coalesce(round(sum(${orderItems.lineTotal}) * 100), 0)`,
        })
        .from(orderItems)
        .innerJoin(orders, eq(orders.id, orderItems.orderId))
        .leftJoin(products, eq(products.id, orderItems.productId))
        .where(where)
        // A product, or a custom line by its name.
        .groupBy(
          orderItems.productId,
          sql`case when ${orderItems.productId} is null then ${orderItems.name} end`,
        )
        .orderBy(desc(sql`sum(${orderItems.quantity})`))
        .limit(5)
        .execute(),
    ]);

    const spentMinor = Number(totals?.spentMinor ?? 0);
    const spentCount = Number(totals?.spentCount ?? 0);
    return {
      count: Number(totals?.count ?? 0),
      spentMinor,
      avgOrderMinor: spentCount ? Math.round(spentMinor / spentCount) : 0,
      lastOrderAt: totals?.lastOrderAt ?? null,
      currency: totals?.currency ?? null,
      recent: recent.map((o) => ({
        id: o.id,
        orderNumber: o.orderNumber,
        channel: o.channel,
        status: o.status,
        totalMinor: Math.round(Number(o.total) * 100),
        currency: o.currency,
        createdAt: o.createdAt,
      })),
      channels: channels.map((c) => ({
        channel: c.channel,
        count: Number(c.count),
        revenueMinor: Number(c.revenueMinor),
      })),
      topProducts: topProducts.map((p) => ({
        productId: p.productId,
        name: p.name,
        quantity: Number(p.quantity),
        revenueMinor: Number(p.revenueMinor),
      })),
    };
  }

  private async invoices(companyId: string, customerId: string) {
    const open = and(
      eq(invoices.companyId, companyId),
      eq(invoices.customerId, customerId),
      eq(invoices.type, 'invoice'),
      inArray(invoices.status, ['issued', 'partially_paid']),
      sql`${invoices.balanceMinor} > 0`,
    );
    const [totals, rows] = await Promise.all([
      this.db
        .select({
          count: sql<number>`count(*)::int`,
          owesMinor: sql<string>`coalesce(sum(${invoices.balanceMinor}), 0)`,
        })
        .from(invoices)
        .where(open)
        .execute()
        .then((r) => r[0]),
      this.db
        .select({
          id: invoices.id,
          number: invoices.number,
          status: invoices.status,
          totalMinor: invoices.totalMinor,
          balanceMinor: invoices.balanceMinor,
          currency: invoices.currency,
          orderId: invoices.orderId,
          orderNumber: orders.orderNumber,
          issuedAt: invoices.issuedAt,
        })
        .from(invoices)
        .leftJoin(orders, eq(orders.id, invoices.orderId))
        .where(open)
        .orderBy(desc(invoices.issuedAt))
        .limit(5)
        .execute(),
    ]);
    return {
      openCount: Number(totals?.count ?? 0),
      owesMinor: Number(totals?.owesMinor ?? 0),
      open: rows.map((i) => ({
        ...i,
        totalMinor: Number(i.totalMinor),
        balanceMinor: Number(i.balanceMinor),
      })),
    };
  }

  private async payments(companyId: string, customerId: string) {
    const rows = await this.db
      .select({
        id: payments.id,
        method: payments.method,
        status: payments.status,
        amountMinor: payments.amountMinor,
        currency: payments.currency,
        provider: payments.provider,
        createdAt: payments.createdAt,
        orderId: payments.orderId,
        orderNumber: orders.orderNumber,
      })
      .from(payments)
      .innerJoin(orders, eq(orders.id, payments.orderId))
      .where(
        and(eq(orders.companyId, companyId), eq(orders.customerId, customerId)),
      )
      .orderBy(desc(payments.createdAt))
      .limit(5)
      .execute();
    return {
      recent: rows.map((p) => ({ ...p, amountMinor: Number(p.amountMinor) })),
    };
  }

  /**
   * The open deal that needs attention first: the soonest follow-up, then
   * the newest. Only deals this person may see (DealAccessService.scope,
   * the same rule as the board).
   */
  private async nextDeal(actor: User, customerId: string) {
    const [row] = await this.db
      .select({
        id: deals.id,
        title: deals.title,
        valueMinor: deals.valueMinor,
        currency: deals.currency,
        nextFollowUpAt: deals.nextFollowUpAt,
        stageName: pipelineStages.name,
        stageType: pipelineStages.type,
        // Where it sits among its pipeline's open stages, for its colour.
        openRank: sql<number>`(
          select count(*)::int from ${pipelineStages} as s
          where s.pipeline_id = ${pipelineStages.pipelineId}
            and s.type = 'open'
            and s.position < ${pipelineStages.position}
        )`,
      })
      .from(deals)
      .innerJoin(pipelineStages, eq(pipelineStages.id, deals.stageId))
      .where(
        and(
          this.dealAccess.scope(actor),
          eq(deals.customerId, customerId),
          isNull(deals.archivedAt),
          inArray(pipelineStages.type, ['open', 'on_hold']),
        ),
      )
      .orderBy(
        sql`${deals.nextFollowUpAt} asc nulls last`,
        desc(deals.updatedAt),
        asc(deals.id),
      )
      .limit(1)
      .execute();
    if (!row) return null;
    return {
      ...row,
      valueMinor: Number(row.valueMinor),
      openRank: Number(row.openRank),
    };
  }
}
