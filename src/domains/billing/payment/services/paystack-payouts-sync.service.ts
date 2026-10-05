import {
  BadGatewayException,
  Inject,
  Injectable,
  Logger,
  OnApplicationBootstrap,
} from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { HttpService } from '@nestjs/axios';
import { firstValueFrom } from 'rxjs';
import { and, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db as DbType } from 'src/infrastructure/drizzle/types/drizzle';
import {
  bankAccounts,
  payments,
  payoutItems,
  payouts,
} from 'src/infrastructure/drizzle/schema';
import { getPlatformSecretKey } from './paystack-platform.config';
import { extractSplit } from './paystack.service';

const BASE_URL = 'https://api.paystack.co';
const PAGE_SIZE = 100;
const MAX_PAGES = 20;
const DAY_MS = 24 * 60 * 60 * 1000;
/** The first sync reaches back this far; later ones re-read recent settlements only. */
const BACKFILL_DAYS = 90;
const LOOKBACK_DAYS = 14;

const isoDay = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (day: string, n: number) =>
  isoDay(new Date(new Date(`${day}T00:00:00.000Z`).getTime() + n * DAY_MS));

function num(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? Math.trunc(v) : null;
}

function date(v: unknown): Date | null {
  if (typeof v !== 'string' || !v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}

export type BuiltPayoutItem = {
  reference: string;
  channel: string | null;
  paidAt: Date | null;
  amountMinor: number;
  paystackFeeMinor: number | null;
  platformFeeMinor: number | null;
  merchantMinor: number | null;
  paymentId: string | null;
};

export type BuiltPayout = {
  status: string;
  currency: string;
  settlementDate: Date | null;
  paidOutMinor: number;
  salesMinor: number;
  paystackFeeMinor: number;
  platformFeeMinor: number;
  deductionsMinor: number | null;
  itemCount: number;
  unmatchedMinor: number;
};

/** One of the merchant's own payments, with the split recorded when it was confirmed. */
export type OwnPayment = {
  id: string;
  gatewayFeeMinor: number | null;
  platformFeeMinor: number | null;
  merchantSettledMinor: number | null;
};

/**
 * A settlement to a merchant's subaccount, as a payout and its items.
 *
 * Paystack lists a settlement's transactions without promising they are all
 * the merchant's, so a transaction counts only when it carries this
 * settlement's subaccount code, or carries no code and its reference is one
 * of the merchant's own payments (`ownPayments`, keyed by reference).
 * SalesCenta's own charges (subscriptions) carry no code and match no
 * merchant payment, so they never count.
 *
 * Paystack's total_processed / total_fees are for the whole batch, so sales
 * and fees are added up from the items; paid out is Paystack's amount. A
 * settlement's transaction list carries no fee split, so each item's fees and
 * share come from our payment, recorded from Paystack's verify response when
 * it was confirmed; Paystack's own split is only the fallback.
 */
export function buildPayout(
  settlement: any,
  transactions: any[],
  ownPayments: Map<string, OwnPayment>,
): { payout: BuiltPayout; items: BuiltPayoutItem[] } {
  const code = settlement?.subaccount?.subaccount_code;

  const items: BuiltPayoutItem[] = transactions
    .filter((t) => {
      const reference = t?.reference;
      if (typeof reference !== 'string' || !reference) return false;
      const txnCode = t?.subaccount?.subaccount_code;
      return txnCode ? txnCode === code : ownPayments.has(reference);
    })
    .map((t) => {
      const split = extractSplit(t);
      const own = ownPayments.get(t.reference);
      return {
        reference: t.reference,
        channel: typeof t?.channel === 'string' ? t.channel : null,
        paidAt: date(t?.paid_at ?? t?.paidAt),
        amountMinor: num(t?.amount) ?? 0,
        paystackFeeMinor: own?.gatewayFeeMinor ?? split.gatewayFeeMinor,
        platformFeeMinor: own?.platformFeeMinor ?? split.platformFeeMinor,
        merchantMinor: own?.merchantSettledMinor ?? split.merchantSettledMinor,
        paymentId: own?.id ?? null,
      };
    });

  const sum = (pick: (i: BuiltPayoutItem) => number | null) =>
    items.reduce((total, i) => total + (pick(i) ?? 0), 0);

  const paidOutMinor =
    num(settlement?.effective_amount) ?? num(settlement?.total_amount) ?? 0;

  return {
    payout: {
      status: String(settlement?.status ?? 'unknown'),
      currency: String(settlement?.currency ?? 'NGN'),
      settlementDate: date(
        settlement?.settlement_date ?? settlement?.createdAt,
      ),
      paidOutMinor,
      salesMinor: sum((i) => i.amountMinor),
      paystackFeeMinor: sum((i) => i.paystackFeeMinor),
      platformFeeMinor: sum((i) => i.platformFeeMinor),
      deductionsMinor: num(settlement?.deductions),
      itemCount: items.length,
      unmatchedMinor: paidOutMinor - sum((i) => i.merchantMinor),
    },
    items,
  };
}

/**
 * Copies Paystack settlements paid to merchants' subaccounts into payouts /
 * payout_items, twice a day: Paystack pays out before 9am Lagos time, so the
 * morning run normally finds the day's payout already paid, and the evening
 * one catches anything that was still processing.
 */
@Injectable()
export class PaystackPayoutsSyncService implements OnApplicationBootstrap {
  private readonly logger = new Logger(PaystackPayoutsSyncService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: DbType,
    private readonly http: HttpService,
  ) {}

  // Until a first sync, merchants would see no payouts and every recent
  // payment as awaiting, and a payout that didn't add up would wait for the
  // next run to be corrected; so start-up syncs in either case rather than
  // waiting for 9am or 9pm.
  onApplicationBootstrap(): void {
    void this.syncOnStart();
  }

  async syncOnStart(): Promise<void> {
    try {
      const [{ stored, unmatched }] = await this.db
        .select({
          stored: sql<number>`cast(count(*) as int)`,
          unmatched: sql<number>`cast(count(*) filter (where ${payouts.unmatchedMinor} <> 0) as int)`,
        })
        .from(payouts)
        .where(eq(payouts.provider, 'paystack'))
        .execute();
      if (stored === 0 || unmatched > 0) await this.runSync();
    } catch (err: any) {
      this.logger.warn(
        `[PaystackPayoutsSync] Start-up sync skipped: ${err?.message}`,
      );
    }
  }

  @Cron('0 9,21 * * *', {
    name: 'paystack-payouts-sync',
    timeZone: 'Africa/Lagos',
  })
  async runSync(): Promise<void> {
    try {
      const result = await this.sync(new Date());
      this.logger.log(
        `[PaystackPayoutsSync] ${result.stored} of ${result.settlements} settlements stored`,
      );
    } catch (err: any) {
      this.logger.error(
        `[PaystackPayoutsSync] Sync failed: ${err?.message}`,
        err?.stack,
      );
    }
  }

  async sync(now: Date): Promise<{ settlements: number; stored: number }> {
    // Every subaccount a merchant has ever settled to: one who switched
    // banks still has payouts on the old one.
    const accounts = await this.db
      .select({
        companyId: bankAccounts.companyId,
        code: bankAccounts.paystackSubaccountCode,
      })
      .from(bankAccounts)
      .where(isNotNull(bankAccounts.paystackSubaccountCode))
      .execute();

    const companyByCode = new Map(
      accounts
        .filter((a): a is { companyId: string; code: string } => !!a.code)
        .map((a) => [a.code, a.companyId]),
    );
    if (companyByCode.size === 0) return { settlements: 0, stored: 0 };

    const [{ count }] = await this.db
      .select({ count: sql<number>`cast(count(*) as int)` })
      .from(payouts)
      .where(eq(payouts.provider, 'paystack'))
      .execute();

    const today = isoDay(now);
    const from = addDays(today, -(count > 0 ? LOOKBACK_DAYS : BACKFILL_DAYS));
    // Unfiltered: Paystack's subaccount filter doesn't narrow the list on its
    // own (it still returns SalesCenta's settlement), so match codes here.
    const settlements = await this.paged('/settlement', {
      from,
      // Paystack's `to` is a timestamp, so the next midnight covers today.
      to: addDays(today, 1),
    });

    let stored = 0;
    for (const settlement of settlements) {
      const code = settlement?.subaccount?.subaccount_code;
      const companyId =
        typeof code === 'string' ? companyByCode.get(code) : undefined;
      // SalesCenta's own settlement (no subaccount), or not one of ours.
      if (!companyId) continue;

      try {
        if (await this.alreadyPaid(settlement)) continue;
        await this.store(companyId, code, settlement);
        stored++;
      } catch (err: any) {
        this.logger.error(
          `[PaystackPayoutsSync] Settlement ${settlement?.id} failed: ${err?.message}`,
          err?.stack,
        );
      }
    }

    return { settlements: settlements.length, stored };
  }

  // A paid settlement's transactions don't change, so one that added up is
  // read once. One that didn't is read again every run, so it corrects itself
  // once whatever was missing (e.g. our payment record) is there.
  private async alreadyPaid(settlement: any): Promise<boolean> {
    if (settlement?.status !== 'success') return false;
    const [existing] = await this.db
      .select({
        status: payouts.status,
        unmatchedMinor: payouts.unmatchedMinor,
      })
      .from(payouts)
      .where(
        and(
          eq(payouts.provider, 'paystack'),
          eq(payouts.providerPayoutId, Number(settlement.id)),
        ),
      )
      .limit(1)
      .execute();
    return existing?.status === 'success' && existing.unmatchedMinor === 0;
  }

  private async store(companyId: string, code: string, settlement: any) {
    const transactions = await this.paged(
      `/settlement/${settlement.id}/transactions`,
      {},
    );

    const references = transactions
      .map((t) => t?.reference)
      .filter((r): r is string => typeof r === 'string' && !!r);
    const own = references.length
      ? await this.db
          .select({
            id: payments.id,
            reference: payments.providerRef,
            gatewayFeeMinor: payments.gatewayFeeMinor,
            platformFeeMinor: payments.platformFeeMinor,
            merchantSettledMinor: payments.merchantSettledMinor,
          })
          .from(payments)
          .where(
            and(
              eq(payments.companyId, companyId),
              eq(payments.provider, 'paystack'),
              inArray(payments.providerRef, references),
            ),
          )
          .execute()
      : [];
    const ownPayments = new Map<string, OwnPayment>();
    for (const { reference, ...payment } of own) {
      if (reference) ownPayments.set(reference, payment);
    }

    const { payout, items } = buildPayout(
      settlement,
      transactions,
      ownPayments,
    );

    if (payout.unmatchedMinor !== 0) {
      this.logger.warn(
        `[PaystackPayoutsSync] Settlement ${settlement.id} (${code}) paid ${payout.paidOutMinor} but its ${payout.itemCount} matched of ${transactions.length} transactions add up to ${payout.paidOutMinor - payout.unmatchedMinor}`,
      );
    }

    // The merchant's bank details stay out of the stored copy.
    const raw = { ...settlement, subaccount: { subaccount_code: code } };
    const syncedAt = new Date();

    await this.db.transaction(async (tx) => {
      const [row] = await tx
        .insert(payouts)
        .values({
          companyId,
          provider: 'paystack',
          providerPayoutId: Number(settlement.id),
          subaccountCode: code,
          ...payout,
          raw,
          syncedAt,
        })
        .onConflictDoUpdate({
          target: [payouts.provider, payouts.providerPayoutId],
          set: { ...payout, raw, syncedAt, updatedAt: syncedAt },
        })
        .returning({ id: payouts.id })
        .execute();

      await tx
        .delete(payoutItems)
        .where(eq(payoutItems.payoutId, row.id))
        .execute();

      if (items.length) {
        await tx
          .insert(payoutItems)
          .values(items.map((i) => ({ ...i, companyId, payoutId: row.id })))
          .onConflictDoNothing()
          .execute();
      }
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
        `[PaystackPayoutsSync] GET ${path} failed: ${err?.response?.status ?? ''} ${JSON.stringify(err?.response?.data ?? err?.message)}`,
      );
      throw new BadGatewayException(`Paystack ${path} failed`);
    }
  }
}
