import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, desc, eq, gte, lt, sql } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db as DbType } from 'src/infrastructure/drizzle/types/drizzle';
import {
  bankAccounts,
  merchantWalletEntries,
  orders,
  payouts,
} from 'src/infrastructure/drizzle/schema';
import {
  SELLER_COMMISSION_BPS,
  commissionMinor,
  releaseCutoff,
  summarize,
} from './wallet-ledger';

const DAY_MS = 24 * 60 * 60 * 1000;
const isoDay = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (day: string, n: number) =>
  isoDay(new Date(new Date(`${day}T00:00:00.000Z`).getTime() + n * DAY_MS));
const startOf = (day: string) => new Date(`${day}T00:00:00.000Z`);

/**
 * The ledger of what SalesCenta owes merchants for sales it made as the
 * seller (merchant_wallet_entries). Payout runs live in WalletPayoutsService.
 */
@Injectable()
export class MerchantWalletService {
  private readonly logger = new Logger(MerchantWalletService.name);

  constructor(@Inject(DRIZZLE) private readonly db: DbType) {}

  /**
   * Records a paid sale and SalesCenta's commission on it, both held until
   * the order has been fulfilled for the hold period. Safe to call more
   * than once for the same payment: there's one sale and one commission
   * per payment.
   */
  async creditSale(input: {
    companyId: string;
    storeId: string | null;
    orderId: string;
    paymentId: string;
    amountMinor: number;
    currency: string;
  }): Promise<void> {
    if (!(input.amountMinor > 0)) return;

    const common = {
      companyId: input.companyId,
      storeId: input.storeId,
      orderId: input.orderId,
      paymentId: input.paymentId,
      currency: input.currency,
      status: 'held' as const,
    };

    await this.db
      .insert(merchantWalletEntries)
      .values([
        { ...common, kind: 'sale', amountMinor: input.amountMinor },
        {
          ...common,
          kind: 'commission',
          amountMinor: -commissionMinor(input.amountMinor),
          note: `${SELLER_COMMISSION_BPS / 100}% commission`,
        },
      ])
      .onConflictDoNothing({
        target: [merchantWalletEntries.paymentId, merchantWalletEntries.kind],
      })
      .execute();
  }

  /**
   * Moves held sales and their commission to available once their order
   * was fulfilled at least the hold period ago. An order cancelled or
   * refunded in the meantime stays held: its refund is taken from the
   * merchant's balance instead.
   */
  async releaseDue(now = new Date()): Promise<number> {
    const cutoff = releaseCutoff(now);
    const result: any = await this.db.execute(sql`
      UPDATE ${merchantWalletEntries} AS e
      SET status = 'available', available_at = ${now}, updated_at = ${now}
      FROM ${orders} AS o
      WHERE e.order_id = o.id
        AND e.status = 'held'
        AND e.kind IN ('sale', 'commission')
        AND o.fulfilled_at IS NOT NULL
        AND o.fulfilled_at <= ${cutoff}
        AND o.status NOT IN ('cancelled', 'refunded')
    `);
    const released = Number(result?.rowCount ?? 0);
    if (released > 0) {
      this.logger.log(`Released ${released} wallet entries past their hold`);
    }
    return released;
  }

  /**
   * The merchant's Wallet page. Balances are all-time (what's held or owed
   * right now); entries and payouts are those in the date range, which
   * defaults to the last 90 days, by UTC day like Paystack's payouts list.
   */
  async overview(
    companyId: string,
    filter: { from?: string; to?: string } = {},
  ) {
    const to = filter.to ?? isoDay(new Date());
    const from = filter.from ?? addDays(to, -90);

    const balanceRows = await this.db
      .select({
        status: merchantWalletEntries.status,
        amountMinor: merchantWalletEntries.amountMinor,
        payoutId: merchantWalletEntries.payoutId,
      })
      .from(merchantWalletEntries)
      .where(eq(merchantWalletEntries.companyId, companyId))
      .execute();

    const entries = await this.db
      .select({
        id: merchantWalletEntries.id,
        kind: merchantWalletEntries.kind,
        amountMinor: merchantWalletEntries.amountMinor,
        currency: merchantWalletEntries.currency,
        status: merchantWalletEntries.status,
        availableAt: merchantWalletEntries.availableAt,
        createdAt: merchantWalletEntries.createdAt,
        note: merchantWalletEntries.note,
        orderId: merchantWalletEntries.orderId,
        orderNumber: orders.orderNumber,
        payoutId: merchantWalletEntries.payoutId,
      })
      .from(merchantWalletEntries)
      .leftJoin(orders, eq(orders.id, merchantWalletEntries.orderId))
      .where(
        and(
          eq(merchantWalletEntries.companyId, companyId),
          gte(merchantWalletEntries.createdAt, startOf(from)),
          lt(merchantWalletEntries.createdAt, startOf(addDays(to, 1))),
        ),
      )
      .orderBy(desc(merchantWalletEntries.createdAt))
      // A year of a busy store's sales; the page lists them, it isn't an export.
      .limit(1000)
      .execute();

    const walletPayouts = await this.db
      .select({
        id: payouts.id,
        status: payouts.status,
        currency: payouts.currency,
        paidOutMinor: payouts.paidOutMinor,
        salesMinor: payouts.salesMinor,
        commissionMinor: payouts.platformFeeMinor,
        deductionsMinor: payouts.deductionsMinor,
        itemCount: payouts.itemCount,
        createdAt: payouts.createdAt,
        paidAt: payouts.settlementDate,
        failureReason: payouts.failureReason,
      })
      .from(payouts)
      .where(
        and(
          eq(payouts.companyId, companyId),
          eq(payouts.provider, 'wallet'),
          gte(payouts.createdAt, startOf(from)),
          lt(payouts.createdAt, startOf(addDays(to, 1))),
        ),
      )
      .orderBy(desc(payouts.createdAt))
      // Weekly runs: a year is at most 53.
      .limit(60)
      .execute();

    // Where payouts go: the same payout account Paystack settles to, so
    // the merchant can see it and change it in one place (Bank Accounts).
    const [account] = await this.db
      .select({
        id: bankAccounts.id,
        bankName: bankAccounts.bankName,
        accountName: bankAccounts.accountName,
        accountNumber: bankAccounts.accountNumber,
        bankCode: bankAccounts.bankCode,
      })
      .from(bankAccounts)
      .where(
        and(
          eq(bankAccounts.companyId, companyId),
          eq(bankAccounts.isPayoutAccount, true),
        ),
      )
      .limit(1)
      .execute();

    return {
      from,
      to,
      currency: entries[0]?.currency ?? 'NGN',
      balances: summarize(balanceRows),
      entries,
      payouts: walletPayouts,
      payoutAccount: account
        ? {
            id: account.id,
            bankName: account.bankName,
            accountName: account.accountName,
            // In full: it's their own account, and they need to check it's right.
            accountNumber: account.accountNumber,
            // A transfer needs the bank code; without it payouts can't go out.
            canReceivePayouts: !!account.bankCode,
          }
        : null,
    };
  }
}
