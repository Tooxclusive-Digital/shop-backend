import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, desc, eq, sql } from 'drizzle-orm';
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

  /** The merchant's Wallet page: balances, recent entries and payouts. */
  async overview(companyId: string) {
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
      .where(eq(merchantWalletEntries.companyId, companyId))
      .orderBy(desc(merchantWalletEntries.createdAt))
      .limit(50)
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
        and(eq(payouts.companyId, companyId), eq(payouts.provider, 'wallet')),
      )
      .orderBy(desc(payouts.createdAt))
      .limit(20)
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
      currency: entries[0]?.currency ?? 'NGN',
      balances: summarize(balanceRows),
      entries,
      payouts: walletPayouts,
      payoutAccount: account
        ? {
            id: account.id,
            bankName: account.bankName,
            accountName: account.accountName,
            // Their own account, but the last four is enough to recognise it.
            accountNumberLast4: account.accountNumber.slice(-4),
            // A transfer needs the bank code; without it payouts can't go out.
            canReceivePayouts: !!account.bankCode,
          }
        : null,
    };
  }
}
