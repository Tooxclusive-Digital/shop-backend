import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, desc, eq, gte, isNotNull, lt, notExists, or } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db as DbType } from 'src/infrastructure/drizzle/types/drizzle';
import {
  bankAccounts,
  orders,
  payments,
  payoutItems,
  payouts,
} from 'src/infrastructure/drizzle/schema';
import { PaystackSubaccountsService } from './paystack-subaccounts.service';

const DAY_MS = 24 * 60 * 60 * 1000;
const PENDING_LOOKBACK_DAYS = 90;

export const PAYOUT_STATUSES = [
  'success',
  'processing',
  'pending',
  'failed',
] as const;
export type PayoutStatus = (typeof PAYOUT_STATUSES)[number];

export type Payout = {
  id: number;
  status: string;
  currency: string;
  settlementDate: string | null;
  salesMinor: number | null;
  feesMinor: number | null;
  paidOutMinor: number | null;
  deductionsMinor: number | null;
};

export type PayoutTransaction = {
  reference: string;
  paidAt: string | null;
  channel: string | null;
  amountMinor: number | null;
  paystackFeeMinor: number | null;
  platformFeeMinor: number | null;
  merchantMinor: number | null;
  orderId: string | null;
  orderNumber: string | null;
};

export type PayoutsUnavailable = {
  available: false;
  reason: 'own_keys' | 'not_connected';
};

export type PayoutList =
  | PayoutsUnavailable
  | { available: true; from: string; to: string; payouts: Payout[] };

export type PayoutDetail =
  | PayoutsUnavailable
  | { available: true; payout: Payout; transactions: PayoutTransaction[] };

export type PendingPayout =
  | PayoutsUnavailable
  | {
      available: true;
      currency: string;
      totalMinor: number;
      transactions: PayoutTransaction[];
    };

const isoDay = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (day: string, n: number) =>
  isoDay(new Date(new Date(`${day}T00:00:00.000Z`).getTime() + n * DAY_MS));
const startOf = (day: string) => new Date(`${day}T00:00:00.000Z`);

function toPayout(row: typeof payouts.$inferSelect): Payout {
  return {
    // Paystack's settlement id: the admin's payout links already use it.
    // Only Paystack settlements reach here (queries filter provider), and
    // every one has an id; wallet payouts are listed by WalletPayoutsService.
    id: Number(row.providerPayoutId),
    status: row.status,
    currency: row.currency,
    settlementDate: row.settlementDate
      ? row.settlementDate.toISOString()
      : null,
    salesMinor: row.salesMinor,
    feesMinor: row.paystackFeeMinor + row.platformFeeMinor,
    paidOutMinor: row.paidOutMinor,
    deductionsMinor: row.deductionsMinor,
  };
}

/**
 * Merchants' Paystack payouts, read from the payouts / payout_items tables
 * that PaystackPayoutsSyncService fills twice a day; nothing here calls
 * Paystack. Only subaccount merchants' payouts are visible to us: own-key
 * merchants see theirs in Paystack.
 */
@Injectable()
export class PaystackPayoutsService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DbType,
    private readonly subaccounts: PaystackSubaccountsService,
  ) {}

  async list(
    companyId: string,
    filter: { from?: string; to?: string; status?: PayoutStatus },
  ): Promise<PayoutList> {
    const to = filter.to ?? isoDay(new Date());
    const from = filter.from ?? addDays(to, -90);

    const access = await this.resolveAccess(companyId);
    if (!access.available) return access;

    const rows = await this.db
      .select()
      .from(payouts)
      .where(
        and(
          eq(payouts.companyId, companyId),
          eq(payouts.provider, 'paystack'),
          gte(payouts.settlementDate, startOf(from)),
          lt(payouts.settlementDate, startOf(addDays(to, 1))),
          filter.status ? eq(payouts.status, filter.status) : undefined,
        ),
      )
      .orderBy(desc(payouts.settlementDate))
      .execute();

    return { available: true, from, to, payouts: rows.map(toPayout) };
  }

  async get(companyId: string, settlementId: number): Promise<PayoutDetail> {
    const access = await this.resolveAccess(companyId);
    if (!access.available) return access;

    const [payout] = await this.db
      .select()
      .from(payouts)
      .where(
        and(
          eq(payouts.companyId, companyId),
          eq(payouts.provider, 'paystack'),
          eq(payouts.providerPayoutId, settlementId),
        ),
      )
      .limit(1)
      .execute();
    if (!payout) throw new NotFoundException('Payout not found');

    const items = await this.db
      .select({
        reference: payoutItems.reference,
        paidAt: payoutItems.paidAt,
        channel: payoutItems.channel,
        amountMinor: payoutItems.amountMinor,
        paystackFeeMinor: payoutItems.paystackFeeMinor,
        platformFeeMinor: payoutItems.platformFeeMinor,
        merchantMinor: payoutItems.merchantMinor,
        orderId: payments.orderId,
        orderNumber: orders.orderNumber,
      })
      .from(payoutItems)
      .leftJoin(payments, eq(payments.id, payoutItems.paymentId))
      .leftJoin(
        orders,
        and(
          eq(orders.id, payments.orderId),
          eq(orders.companyId, payments.companyId),
        ),
      )
      .where(
        and(
          eq(payoutItems.companyId, companyId),
          eq(payoutItems.payoutId, payout.id),
        ),
      )
      .orderBy(desc(payoutItems.paidAt))
      .execute();

    return {
      available: true,
      payout: toPayout(payout),
      transactions: items.map((i) => ({
        ...i,
        paidAt: i.paidAt ? i.paidAt.toISOString() : null,
        orderId: i.orderId ?? null,
        orderNumber: i.orderNumber ?? null,
      })),
    };
  }

  // A payment waits until it is in a payout Paystack has paid; while that
  // payout is still processing, it keeps waiting.
  async pending(companyId: string): Promise<PendingPayout> {
    const access = await this.resolveAccess(companyId);
    if (!access.available) return access;

    const inPaidPayout = this.db
      .select({ id: payoutItems.id })
      .from(payoutItems)
      .innerJoin(payouts, eq(payouts.id, payoutItems.payoutId))
      .where(
        and(
          eq(payoutItems.companyId, payments.companyId),
          eq(payouts.provider, 'paystack'),
          eq(payouts.status, 'success'),
          or(
            eq(payoutItems.paymentId, payments.id),
            eq(payoutItems.reference, payments.providerRef),
          ),
        ),
      );

    const waiting = await this.db
      .select({
        reference: payments.providerRef,
        currency: payments.currency,
        amountMinor: payments.amountMinor,
        platformFeeMinor: payments.platformFeeMinor,
        gatewayFeeMinor: payments.gatewayFeeMinor,
        merchantSettledMinor: payments.merchantSettledMinor,
        receivedAt: payments.receivedAt,
        meta: payments.meta,
        orderId: payments.orderId,
        orderNumber: orders.orderNumber,
      })
      .from(payments)
      .leftJoin(
        orders,
        and(
          eq(orders.id, payments.orderId),
          eq(orders.companyId, payments.companyId),
        ),
      )
      .where(
        and(
          eq(payments.companyId, companyId),
          eq(payments.provider, 'paystack'),
          eq(payments.settlementModel, 'subaccount'),
          eq(payments.status, 'succeeded'),
          gte(
            payments.receivedAt,
            new Date(Date.now() - PENDING_LOOKBACK_DAYS * DAY_MS),
          ),
          notExists(inPaidPayout),
        ),
      )
      .orderBy(desc(payments.receivedAt))
      .execute();

    const transactions: PayoutTransaction[] = waiting.map((p) => ({
      reference: p.reference ?? '',
      paidAt: p.receivedAt ? p.receivedAt.toISOString() : null,
      channel: (p.meta as { channel?: string } | null)?.channel ?? null,
      amountMinor: p.amountMinor,
      paystackFeeMinor: p.gatewayFeeMinor,
      platformFeeMinor: p.platformFeeMinor,
      merchantMinor: p.merchantSettledMinor,
      orderId: p.orderId,
      orderNumber: p.orderNumber ?? null,
    }));

    return {
      available: true,
      currency: waiting[0]?.currency ?? 'NGN',
      totalMinor: transactions.reduce(
        (sum, t) => sum + (t.merchantMinor ?? 0),
        0,
      ),
      transactions,
    };
  }

  private async resolveAccess(
    companyId: string,
  ): Promise<PayoutsUnavailable | { available: true }> {
    if (!(await this.subaccounts.usesSubaccount(companyId))) {
      return { available: false, reason: 'own_keys' };
    }

    // Any account the company has ever settled to: a merchant who switched
    // banks still has payouts on the old subaccount.
    const [account] = await this.db
      .select({ code: bankAccounts.paystackSubaccountCode })
      .from(bankAccounts)
      .where(
        and(
          eq(bankAccounts.companyId, companyId),
          isNotNull(bankAccounts.paystackSubaccountCode),
        ),
      )
      .limit(1)
      .execute();

    return account
      ? { available: true }
      : { available: false, reason: 'not_connected' };
  }
}
