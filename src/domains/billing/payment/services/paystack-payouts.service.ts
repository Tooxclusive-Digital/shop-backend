import {
  BadGatewayException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { firstValueFrom } from 'rxjs';
import { and, eq, gte, inArray, isNotNull } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db as DbType } from 'src/infrastructure/drizzle/types/drizzle';
import {
  bankAccounts,
  orders,
  payments,
} from 'src/infrastructure/drizzle/schema';
import { CacheService } from 'src/infrastructure/cache/cache.service';
import { getPlatformSecretKey } from './paystack-platform.config';
import { PaystackSubaccountsService } from './paystack-subaccounts.service';
import { extractSplit } from './paystack.service';

const BASE_URL = 'https://api.paystack.co';
const PAGE_SIZE = 100;
const MAX_PAGES = 20;
const CACHE_TTL_SECONDS = 10 * 60;
const SUBACCOUNT_ID_TTL_SECONDS = 24 * 60 * 60;
const DAY_MS = 24 * 60 * 60 * 1000;
const PENDING_LOOKBACK_DAYS = 90;
// Paystack pays out everything from before roughly the previous business day, so payments older than this before the last payout are settled.
const SETTLED_OVERLAP_DAYS = 3;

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

function num(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? Math.trunc(v) : null;
}

function toPayout(s: any): Payout {
  return {
    id: Number(s.id),
    status: String(s.status ?? 'unknown'),
    currency: String(s.currency ?? 'NGN'),
    settlementDate: s.settlement_date ?? s.createdAt ?? null,
    salesMinor: num(s.total_processed),
    feesMinor: num(s.total_fees),
    paidOutMinor: num(s.effective_amount) ?? num(s.total_amount),
    deductionsMinor: num(s.deductions),
  };
}

// Paystack's total_processed and total_fees are for the whole settlement
// batch (every merchant and SalesCenta), and a subaccount's total_fees is 0,
// so sales and fees come from the merchant's own transactions. Paid out stays
// Paystack's: it is the amount that reached their bank.
function withOwnTotals(
  payout: Payout,
  transactions: PayoutTransaction[],
): Payout {
  const salesMinor = transactions.reduce(
    (sum, t) => sum + (t.amountMinor ?? 0),
    0,
  );
  const feesMinor = transactions.reduce(
    (sum, t) =>
      sum +
      (t.amountMinor !== null && t.merchantMinor !== null
        ? t.amountMinor - t.merchantMinor
        : (t.paystackFeeMinor ?? 0) + (t.platformFeeMinor ?? 0)),
    0,
  );
  return { ...payout, salesMinor, feesMinor };
}

// Only subaccount merchants' payouts are visible to us; own-key merchants see theirs in Paystack.
@Injectable()
export class PaystackPayoutsService {
  private readonly logger = new Logger(PaystackPayoutsService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: DbType,
    private readonly http: HttpService,
    private readonly cache: CacheService,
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

    const key = `paystack:payouts:${companyId}:${from}:${to}:${filter.status ?? 'all'}`;
    const payouts = await this.cache.getOrSetCache(
      key,
      async () => {
        const settlements = await this.fetchPayouts(
          access,
          from,
          to,
          filter.status,
        );
        // Paystack's own totals cover the whole settlement batch, every
        // merchant and SalesCenta included; add up this merchant's share.
        return Promise.all(
          settlements.map(async (payout) =>
            withOwnTotals(
              payout,
              await this.toTransactions(
                companyId,
                await this.ownTransactions(payout.id, access.subaccountCodes),
              ),
            ),
          ),
        );
      },
      { ttlSeconds: CACHE_TTL_SECONDS },
    );

    return { available: true, from, to, payouts };
  }

  // Ownership comes from this company's own filtered list for that day; order references can't prove it, every store starts at ORD-000001.
  async get(
    companyId: string,
    settlementId: number,
    settlementDay: string,
  ): Promise<PayoutDetail> {
    const access = await this.resolveAccess(companyId);
    if (!access.available) return access;

    const key = `paystack:payout:${companyId}:${settlementId}`;
    return this.cache.getOrSetCache(
      key,
      async () => {
        const window = await this.fetchPayouts(
          access,
          addDays(settlementDay, -1),
          addDays(settlementDay, 1),
        );
        const payout = window.find((p) => p.id === settlementId);
        if (!payout) throw new NotFoundException('Payout not found');

        const transactions = await this.toTransactions(
          companyId,
          await this.ownTransactions(settlementId, access.subaccountCodes),
        );

        return {
          available: true as const,
          payout: withOwnTotals(payout, transactions),
          transactions,
        };
      },
      { ttlSeconds: CACHE_TTL_SECONDS },
    );
  }

  // Paystack can't list unsettled payments per subaccount, so start from ours and drop any already in a recent payout.
  async pending(companyId: string): Promise<PendingPayout> {
    const access = await this.resolveAccess(companyId);
    if (!access.available) return access;

    return this.cache.getOrSetCache(
      `paystack:payouts-pending:${companyId}`,
      async () => {
        const today = isoDay(new Date());
        const lookbackStart = addDays(today, -PENDING_LOOKBACK_DAYS);
        const settlements = await this.fetchPayouts(
          access,
          lookbackStart,
          today,
        );

        const lastPaid = settlements.find(
          (s) => s.status === 'success' && s.settlementDate,
        );
        const since = lastPaid
          ? addDays(
              lastPaid.settlementDate!.slice(0, 10),
              -SETTLED_OVERLAP_DAYS,
            )
          : lookbackStart;

        const candidates = await this.db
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
              gte(payments.receivedAt, new Date(`${since}T00:00:00.000Z`)),
            ),
          )
          .execute();

        const recentPayouts = settlements.filter(
          (s) => (s.settlementDate ?? '') >= since,
        );
        const settledRefs = new Set(
          (
            await Promise.all(
              recentPayouts.map((s) =>
                this.paged(`/settlement/${s.id}/transactions`, {}),
              ),
            )
          )
            .flat()
            .map((t) => t?.reference)
            .filter((r): r is string => typeof r === 'string'),
        );

        const waiting = candidates
          .filter((p) => p.reference && !settledRefs.has(p.reference))
          .sort(
            (a, b) =>
              (b.receivedAt?.getTime() ?? 0) - (a.receivedAt?.getTime() ?? 0),
          );

        const transactions: PayoutTransaction[] = waiting.map((p) => ({
          reference: p.reference ?? '',
          paidAt: p.receivedAt ? p.receivedAt.toISOString() : null,
          channel: (p.meta as { channel?: string } | null)?.channel ?? null,
          amountMinor: p.amountMinor,
          paystackFeeMinor: p.gatewayFeeMinor,
          platformFeeMinor: p.platformFeeMinor,
          merchantMinor: p.merchantSettledMinor,
          orderId: p.orderId,
          orderNumber: p.orderNumber,
        }));

        return {
          available: true as const,
          currency: waiting[0]?.currency ?? 'NGN',
          totalMinor: transactions.reduce(
            (sum, t) => sum + (t.merchantMinor ?? 0),
            0,
          ),
          transactions,
        };
      },
      { ttlSeconds: CACHE_TTL_SECONDS },
    );
  }

  private async resolveAccess(
    companyId: string,
  ): Promise<
    | PayoutsUnavailable
    | { available: true; subaccountCodes: string[]; subaccountIds: number[] }
  > {
    if (!(await this.subaccounts.usesSubaccount(companyId))) {
      return { available: false, reason: 'own_keys' };
    }

    // Every account the company has ever settled to, not just today's: a
    // merchant who switched banks still has payouts on the old subaccount.
    const rows = await this.db
      .select({ code: bankAccounts.paystackSubaccountCode })
      .from(bankAccounts)
      .where(
        and(
          eq(bankAccounts.companyId, companyId),
          isNotNull(bankAccounts.paystackSubaccountCode),
        ),
      )
      .execute();

    const subaccountCodes = [
      ...new Set(rows.map((r) => r.code).filter((c): c is string => !!c)),
    ];
    if (subaccountCodes.length === 0) {
      return { available: false, reason: 'not_connected' };
    }

    const subaccountIds = await Promise.all(
      subaccountCodes.map((code) => this.subaccountId(code)),
    );

    return { available: true, subaccountCodes, subaccountIds };
  }

  // Paystack filters settlements by the subaccount's numeric id; we store its code.
  private subaccountId(code: string): Promise<number> {
    return this.cache.getOrSetCache(
      `paystack:subaccount-id:${code}`,
      async () => {
        const body = await this.request(`/subaccount/${code}`, {});
        const id = num(body?.data?.id);
        if (id === null) {
          throw new BadGatewayException(
            'Paystack did not return this payout account. Try again shortly.',
          );
        }
        return id;
      },
      { ttlSeconds: SUBACCOUNT_ID_TTL_SECONDS },
    );
  }

  // Paystack's `subaccount` filter still returns the platform's own
  // settlement (subaccount null) for the same day, and may return other
  // merchants', so only settlements to this company's own subaccounts count.
  private async fetchPayouts(
    access: { subaccountCodes: string[]; subaccountIds: number[] },
    from: string,
    to: string,
    status?: PayoutStatus,
  ): Promise<Payout[]> {
    const lists = await Promise.all(
      access.subaccountIds.map((subaccount) =>
        this.paged('/settlement', {
          subaccount,
          from,
          // Paystack's `to` is a timestamp, so the next midnight covers the whole last day.
          to: addDays(to, 1),
          ...(status ? { status } : {}),
        }),
      ),
    );

    const byId = new Map<number, Payout>();
    for (const s of lists.flat()) {
      if (!access.subaccountCodes.includes(s?.subaccount?.subaccount_code)) {
        continue;
      }
      const payout = toPayout(s);
      byId.set(payout.id, payout);
    }

    return [...byId.values()].sort((a, b) =>
      (b.settlementDate ?? '').localeCompare(a.settlementDate ?? ''),
    );
  }

  // A settlement's transactions on this company's subaccounts. A row with no
  // subaccount is SalesCenta's own (e.g. a subscription charge), never theirs.
  private async ownTransactions(
    settlementId: number,
    subaccountCodes: string[],
  ): Promise<any[]> {
    const raw = await this.paged(
      `/settlement/${settlementId}/transactions`,
      {},
    );
    return raw.filter((t) =>
      subaccountCodes.includes(t?.subaccount?.subaccount_code),
    );
  }

  private async toTransactions(
    companyId: string,
    raw: any[],
  ): Promise<PayoutTransaction[]> {
    const refs = raw
      .map((t) => t?.reference)
      .filter((r): r is string => typeof r === 'string');

    const recorded = refs.length
      ? await this.db
          .select({
            reference: payments.providerRef,
            platformFeeMinor: payments.platformFeeMinor,
            gatewayFeeMinor: payments.gatewayFeeMinor,
            merchantSettledMinor: payments.merchantSettledMinor,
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
              inArray(payments.providerRef, refs),
            ),
          )
          .execute()
      : [];

    const byRef = new Map(recorded.map((r) => [r.reference, r]));

    return raw.map((t) => {
      const ours = byRef.get(t?.reference);
      const split = extractSplit(t);
      return {
        reference: String(t?.reference ?? ''),
        paidAt: t?.paid_at ?? t?.paidAt ?? null,
        channel: t?.channel ?? null,
        amountMinor: num(t?.amount),
        // Our own record wins: it was written when the payment was confirmed.
        paystackFeeMinor: ours?.gatewayFeeMinor ?? split.gatewayFeeMinor,
        platformFeeMinor: ours?.platformFeeMinor ?? split.platformFeeMinor,
        merchantMinor: ours?.merchantSettledMinor ?? split.merchantSettledMinor,
        orderId: ours?.orderId ?? null,
        orderNumber: ours?.orderNumber ?? null,
      };
    });
  }

  private async paged(
    path: string,
    params: Record<string, string | number>,
  ): Promise<any[]> {
    const rows: any[] = [];
    for (let page = 1; page <= MAX_PAGES; page++) {
      const body = await this.request(path, {
        ...params,
        perPage: PAGE_SIZE,
        page,
      });
      const data: any[] = Array.isArray(body?.data) ? body.data : [];
      rows.push(...data);
      const pageCount = num(body?.meta?.pageCount) ?? 1;
      if (data.length === 0 || page >= pageCount) break;
    }
    return rows;
  }

  private async request(
    path: string,
    params: Record<string, string | number>,
  ): Promise<any> {
    try {
      const res = await firstValueFrom(
        this.http.get(`${BASE_URL}${path}`, {
          headers: { Authorization: `Bearer ${getPlatformSecretKey()}` },
          params,
        }),
      );
      return res.data;
    } catch (err: any) {
      this.logger.error(
        `[PaystackPayouts] GET ${path} failed: ${err?.response?.status ?? ''} ${JSON.stringify(err?.response?.data ?? err?.message)}`,
      );
      throw new BadGatewayException(
        "Couldn't load payouts from Paystack. Try again shortly.",
      );
    }
  }
}
