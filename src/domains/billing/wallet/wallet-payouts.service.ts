import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, desc, eq, inArray, isNull, lt, sql } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db as DbType } from 'src/infrastructure/drizzle/types/drizzle';
import { defaultId } from 'src/infrastructure/drizzle/id';
import {
  bankAccounts,
  companies,
  merchantWalletEntries,
  orders,
  payoutItems,
  payouts,
} from 'src/infrastructure/drizzle/schema';
import {
  PaystackTransfersService,
  TransferResult,
} from 'src/domains/billing/payment/services/paystack-transfers.service';
import { NotificationsService } from 'src/domains/notification/in-app/notifications.service';
import {
  MIN_PAYOUT_MINOR,
  runTotals,
  transferReferenceFor,
} from './wallet-ledger';

type PayoutRow = typeof payouts.$inferSelect;

const naira = (minor: number) =>
  `₦${(minor / 100).toLocaleString('en-NG', { minimumFractionDigits: 2 })}`;

/**
 * Paying merchants what SalesCenta owes them (merchant_wallet_entries).
 *
 * A weekly run gathers each merchant's available balance into a payout
 * (`payouts`, provider `wallet`, status pending_approval). Someone at
 * SalesCenta approves it in the support app, which sends a Paystack
 * Transfer from SalesCenta's balance to the merchant's payout bank account
 * (processing). Paystack's transfer webhook — or the reconcile check, if
 * the webhook never comes — settles it: success marks its entries paid;
 * failure releases them back to available for the next run.
 *
 * Approval is by hand for now (docs/sell-abroad/plan.md): the Paystack
 * balance is topped up from Stripe by hand too, and a run must not start
 * short.
 */
@Injectable()
export class WalletPayoutsService {
  private readonly logger = new Logger(WalletPayoutsService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: DbType,
    private readonly transfers: PaystackTransfersService,
    private readonly notifications: NotificationsService,
  ) {}

  /**
   * Creates a payout, waiting for approval, for every merchant with at
   * least MIN_PAYOUT_MINOR available and a payout bank account. Entries
   * already claimed by a payout are left alone, so a second run the same
   * day creates nothing new.
   */
  async createRuns(): Promise<{ created: number }> {
    const due = await this.db
      .select({
        companyId: merchantWalletEntries.companyId,
        total: sql<number>`sum(${merchantWalletEntries.amountMinor})::bigint`,
      })
      .from(merchantWalletEntries)
      .where(
        and(
          eq(merchantWalletEntries.status, 'available'),
          isNull(merchantWalletEntries.payoutId),
          eq(merchantWalletEntries.currency, 'NGN'),
        ),
      )
      .groupBy(merchantWalletEntries.companyId)
      .execute();

    let created = 0;
    for (const row of due) {
      if (Number(row.total) < MIN_PAYOUT_MINOR) continue;
      try {
        if (await this.createRun(row.companyId)) created += 1;
      } catch (err) {
        this.logger.error(
          `[WalletPayouts] run for company ${row.companyId} failed`,
          err instanceof Error ? err.stack : String(err),
        );
      }
    }
    if (created > 0) this.logger.log(`Created ${created} wallet payouts`);
    return { created };
  }

  private async createRun(companyId: string): Promise<boolean> {
    return this.db.transaction(async (tx) => {
      const [account] = await tx
        .select({ id: bankAccounts.id })
        .from(bankAccounts)
        .where(
          and(
            eq(bankAccounts.companyId, companyId),
            eq(bankAccounts.isPayoutAccount, true),
          ),
        )
        .limit(1)
        .execute();
      if (!account) {
        this.logger.warn(
          `[WalletPayouts] company ${companyId} is owed money but has no payout account`,
        );
        return false;
      }

      // Locked, so two runs at once can't claim the same entries.
      const entries = await tx
        .select({
          id: merchantWalletEntries.id,
          kind: merchantWalletEntries.kind,
          amountMinor: merchantWalletEntries.amountMinor,
          paymentId: merchantWalletEntries.paymentId,
          orderId: merchantWalletEntries.orderId,
          createdAt: merchantWalletEntries.createdAt,
        })
        .from(merchantWalletEntries)
        .where(
          and(
            eq(merchantWalletEntries.companyId, companyId),
            eq(merchantWalletEntries.status, 'available'),
            isNull(merchantWalletEntries.payoutId),
            eq(merchantWalletEntries.currency, 'NGN'),
          ),
        )
        .orderBy(asc(merchantWalletEntries.createdAt))
        .for('update')
        .execute();

      const totals = runTotals(entries);
      if (totals.netMinor < MIN_PAYOUT_MINOR) return false;

      const id = defaultId();
      await tx
        .insert(payouts)
        .values({
          id,
          companyId,
          provider: 'wallet',
          status: 'pending_approval',
          currency: 'NGN',
          paidOutMinor: totals.netMinor,
          salesMinor: totals.salesMinor,
          paystackFeeMinor: 0,
          platformFeeMinor: totals.commissionMinor,
          deductionsMinor: totals.deductionsMinor,
          itemCount: totals.itemCount,
          unmatchedMinor: 0,
          transferReference: transferReferenceFor(id),
        })
        .execute();

      await tx
        .update(merchantWalletEntries)
        .set({ payoutId: id, updatedAt: new Date() })
        .where(
          inArray(
            merchantWalletEntries.id,
            entries.map((e) => e.id),
          ),
        )
        .execute();

      // One line per sale, with its commission beside it, as the Paystack
      // payout lines show sale, fee and what the merchant got.
      const orderIds = entries
        .map((e) => e.orderId)
        .filter((v): v is string => !!v);
      const numbers = orderIds.length
        ? await tx
            .select({ id: orders.id, orderNumber: orders.orderNumber })
            .from(orders)
            .where(inArray(orders.id, orderIds))
            .execute()
        : [];
      const orderNumber = new Map(numbers.map((o) => [o.id, o.orderNumber]));
      const commissionByPayment = new Map(
        entries
          .filter((e) => e.kind === 'commission' && e.paymentId)
          .map((e) => [e.paymentId!, -Number(e.amountMinor)]),
      );

      const items = entries
        .filter((e) => e.kind === 'sale')
        .map((e) => {
          const fee = e.paymentId
            ? (commissionByPayment.get(e.paymentId) ?? 0)
            : 0;
          return {
            companyId,
            payoutId: id,
            paymentId: e.paymentId,
            reference:
              (e.orderId && orderNumber.get(e.orderId)) || e.paymentId || e.id,
            channel: 'card',
            paidAt: e.createdAt,
            amountMinor: Number(e.amountMinor),
            paystackFeeMinor: 0,
            platformFeeMinor: fee,
            merchantMinor: Number(e.amountMinor) - fee,
          };
        });
      if (items.length) {
        await tx.insert(payoutItems).values(items).execute();
      }

      return true;
    });
  }

  /**
   * Sends an approved payout as a Paystack Transfer. Marked processing
   * before Paystack is called, so a double-click can't send it twice; if
   * Paystack refuses outright (no balance, OTP still on), it goes back to
   * waiting for approval with the reason, to retry once fixed.
   */
  async approve(payoutId: string, approvedBy: string): Promise<PayoutRow> {
    const claimed = await this.db.transaction(async (tx) => {
      const [row] = await tx
        .select()
        .from(payouts)
        .where(and(eq(payouts.id, payoutId), eq(payouts.provider, 'wallet')))
        .for('update')
        .execute();
      if (!row) throw new NotFoundException('Payout not found');
      if (row.status !== 'pending_approval') return { row, fresh: false };

      const [updated] = await tx
        .update(payouts)
        .set({
          status: 'processing',
          approvedBy,
          approvedAt: new Date(),
          failureReason: null,
          updatedAt: new Date(),
        })
        .where(eq(payouts.id, payoutId))
        .returning()
        .execute();
      return { row: updated, fresh: true };
    });

    if (!claimed.fresh) return claimed.row;
    const payout = claimed.row;

    let result: TransferResult;
    try {
      const recipientCode = await this.recipientFor(payout.companyId);
      await this.db
        .update(payouts)
        .set({ recipientCode })
        .where(eq(payouts.id, payout.id))
        .execute();

      result = await this.transfers.initiateTransfer({
        amountMinor: payout.paidOutMinor,
        recipientCode,
        reference: payout.transferReference!,
        reason: 'SalesCenta payout',
      });
    } catch (err) {
      // A retry after a timeout: the transfer may already exist.
      const existing = await this.transfers
        .verifyTransfer(payout.transferReference!)
        .catch(() => null);
      if (existing) {
        result = existing;
      } else {
        const reason = err instanceof Error ? err.message : String(err);
        await this.backToApproval(payout.id, reason);
        throw err instanceof BadRequestException
          ? err
          : new BadRequestException(reason);
      }
    }

    if (result.status === 'otp') {
      await this.backToApproval(
        payout.id,
        'Paystack asked for an OTP. Turn off OTP for transfers in the Paystack dashboard, then approve again.',
      );
      throw new BadRequestException(
        'Paystack asked for an OTP; turn off OTP for transfers and approve again',
      );
    }

    await this.db
      .update(payouts)
      .set({ transferCode: result.transferCode, updatedAt: new Date() })
      .where(eq(payouts.id, payout.id))
      .execute();

    return this.apply(payout.id, result);
  }

  /**
   * transfer.success / transfer.failed / transfer.reversed from Paystack.
   *
   * The event only says which transfer to look at. The webhook also accepts
   * events signed with an Enterprise merchant's own Paystack key, so its
   * status isn't trusted: the transfer is looked up on SalesCenta's account,
   * and that answer settles the payout.
   */
  async handleTransferEvent(type: string, data: any): Promise<void> {
    const reference = typeof data?.reference === 'string' ? data.reference : '';
    if (!reference.startsWith('wallet-payout-')) return;

    const [row] = await this.db
      .select({ id: payouts.id })
      .from(payouts)
      .where(
        and(
          eq(payouts.provider, 'wallet'),
          eq(payouts.transferReference, reference),
        ),
      )
      .limit(1)
      .execute();
    if (!row) {
      this.logger.error(
        `[WalletPayouts] ${type} for unknown transfer ${reference}`,
      );
      return;
    }

    const verified = await this.transfers.verifyTransfer(reference);
    if (!verified) {
      this.logger.error(
        `[WalletPayouts] ${type} for ${reference}, but Paystack has no such transfer on our account`,
      );
      return;
    }
    await this.apply(row.id, verified);
  }

  /**
   * Payouts sent but not settled after half an hour: asks Paystack, in case
   * its webhook didn't arrive.
   */
  async reconcileProcessing(now = new Date()): Promise<number> {
    const stale = await this.db
      .select({ id: payouts.id, reference: payouts.transferReference })
      .from(payouts)
      .where(
        and(
          eq(payouts.provider, 'wallet'),
          eq(payouts.status, 'processing'),
          lt(payouts.approvedAt, new Date(now.getTime() - 30 * 60 * 1000)),
        ),
      )
      .limit(50)
      .execute();

    let settled = 0;
    for (const row of stale) {
      if (!row.reference) continue;
      const result = await this.transfers
        .verifyTransfer(row.reference)
        .catch(() => null);
      if (!result) continue;
      const updated = await this.apply(row.id, result);
      if (updated.status !== 'processing') settled += 1;
    }
    return settled;
  }

  // Settles a payout from a transfer status. Idempotent: a payout already
  // settled isn't changed again.
  private async apply(
    payoutId: string,
    result: TransferResult,
  ): Promise<PayoutRow> {
    const outcome =
      result.status === 'success'
        ? 'success'
        : result.status === 'failed' || result.status === 'reversed'
          ? 'failed'
          : 'processing';

    const { row, changed } = await this.db.transaction(async (tx) => {
      const [current] = await tx
        .select()
        .from(payouts)
        .where(eq(payouts.id, payoutId))
        .for('update')
        .execute();
      if (!current) throw new NotFoundException('Payout not found');
      if (outcome === 'processing' || current.status === outcome) {
        return { row: current, changed: false };
      }
      if (current.status === 'success') {
        // A reversal after success would need a manual adjustment; flag it.
        this.logger.error(
          `[WalletPayouts][ALERT] payout ${payoutId} was ${result.status} after succeeding`,
        );
        return { row: current, changed: false };
      }

      if (outcome === 'success') {
        await tx
          .update(merchantWalletEntries)
          .set({ status: 'paid', updatedAt: new Date() })
          .where(eq(merchantWalletEntries.payoutId, payoutId))
          .execute();
      } else {
        // Back to available, for the next run.
        await tx
          .update(merchantWalletEntries)
          .set({ payoutId: null, updatedAt: new Date() })
          .where(eq(merchantWalletEntries.payoutId, payoutId))
          .execute();
      }

      const [updated] = await tx
        .update(payouts)
        .set({
          status: outcome,
          ...(outcome === 'success'
            ? {
                settlementDate: new Date(),
                paystackFeeMinor: result.feeMinor ?? 0,
              }
            : { failureReason: result.reason ?? `Transfer ${result.status}` }),
          ...(result.transferCode ? { transferCode: result.transferCode } : {}),
          updatedAt: new Date(),
        })
        .where(eq(payouts.id, payoutId))
        .returning()
        .execute();
      return { row: updated, changed: true };
    });

    if (changed && row.status === 'success') {
      await this.notifications
        .create({
          companyId: row.companyId,
          channel: 'both',
          type: 'payment_received',
          title: 'SalesCenta paid you',
          body: `${naira(row.paidOutMinor)} is on its way to your payout bank account, for ${row.itemCount} international ${row.itemCount === 1 ? 'sale' : 'sales'}.`,
          data: { payoutId: row.id },
        })
        .catch((err) =>
          this.logger.error(
            `[WalletPayouts] couldn't notify about payout ${row.id}`,
            err instanceof Error ? err.stack : String(err),
          ),
        );
    }
    return row;
  }

  private async backToApproval(payoutId: string, reason: string) {
    await this.db
      .update(payouts)
      .set({
        status: 'pending_approval',
        failureReason: reason,
        updatedAt: new Date(),
      })
      .where(eq(payouts.id, payoutId))
      .execute();
  }

  // A Paystack recipient for the merchant's payout bank account. Made fresh
  // per payout: cheap, and it can never point at an account the merchant
  // has since changed.
  private async recipientFor(companyId: string): Promise<string> {
    const [account] = await this.db
      .select({
        accountName: bankAccounts.accountName,
        accountNumber: bankAccounts.accountNumber,
        bankCode: bankAccounts.bankCode,
        currency: bankAccounts.currency,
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

    if (!account?.bankCode || !account.accountNumber) {
      throw new BadRequestException(
        'The merchant has no payout bank account with a bank code',
      );
    }
    if (account.currency && account.currency !== 'NGN') {
      throw new BadRequestException(
        `The merchant's payout account is in ${account.currency}, not NGN`,
      );
    }

    return this.transfers.createRecipient({
      name: account.accountName,
      accountNumber: account.accountNumber,
      bankCode: account.bankCode,
      currency: 'NGN',
    });
  }

  // --- Reading ------------------------------------------------------------

  /** Wallet payouts across merchants, for the support app. */
  async listForPlatform(status?: string) {
    const rows = await this.db
      .select({
        id: payouts.id,
        companyId: payouts.companyId,
        companyName: companies.name,
        status: payouts.status,
        currency: payouts.currency,
        paidOutMinor: payouts.paidOutMinor,
        salesMinor: payouts.salesMinor,
        commissionMinor: payouts.platformFeeMinor,
        deductionsMinor: payouts.deductionsMinor,
        itemCount: payouts.itemCount,
        createdAt: payouts.createdAt,
        approvedBy: payouts.approvedBy,
        approvedAt: payouts.approvedAt,
        paidAt: payouts.settlementDate,
        failureReason: payouts.failureReason,
      })
      .from(payouts)
      .innerJoin(companies, eq(companies.id, payouts.companyId))
      .where(
        and(
          eq(payouts.provider, 'wallet'),
          status ? eq(payouts.status, status) : undefined,
        ),
      )
      .orderBy(desc(payouts.createdAt))
      .limit(100)
      .execute();

    const accounts = rows.length
      ? await this.db
          .select({
            companyId: bankAccounts.companyId,
            bankName: bankAccounts.bankName,
            accountNumber: bankAccounts.accountNumber,
            accountName: bankAccounts.accountName,
          })
          .from(bankAccounts)
          .where(
            and(
              inArray(bankAccounts.companyId, [
                ...new Set(rows.map((r) => r.companyId)),
              ]),
              eq(bankAccounts.isPayoutAccount, true),
            ),
          )
          .execute()
      : [];
    const byCompany = new Map(accounts.map((a) => [a.companyId, a]));

    return rows.map((r) => {
      const a = byCompany.get(r.companyId);
      return {
        ...r,
        payoutAccount: a
          ? {
              bankName: a.bankName,
              accountName: a.accountName,
              // Enough to recognise it, not enough to misuse it.
              accountNumberLast4: a.accountNumber.slice(-4),
            }
          : null,
      };
    });
  }

  /** What SalesCenta owes across merchants, against its Paystack balance. */
  async platformSummary() {
    const [owed] = await this.db
      .select({
        heldMinor: sql<number>`coalesce(sum(${merchantWalletEntries.amountMinor}) filter (where ${merchantWalletEntries.status} = 'held'), 0)::bigint`,
        availableMinor: sql<number>`coalesce(sum(${merchantWalletEntries.amountMinor}) filter (where ${merchantWalletEntries.status} = 'available' and ${merchantWalletEntries.payoutId} is null), 0)::bigint`,
        inPayoutMinor: sql<number>`coalesce(sum(${merchantWalletEntries.amountMinor}) filter (where ${merchantWalletEntries.status} = 'available' and ${merchantWalletEntries.payoutId} is not null), 0)::bigint`,
      })
      .from(merchantWalletEntries)
      .where(eq(merchantWalletEntries.currency, 'NGN'))
      .execute();

    const [awaiting] = await this.db
      .select({
        count: sql<number>`count(*)::int`,
        totalMinor: sql<number>`coalesce(sum(${payouts.paidOutMinor}), 0)::bigint`,
      })
      .from(payouts)
      .where(
        and(
          eq(payouts.provider, 'wallet'),
          eq(payouts.status, 'pending_approval'),
        ),
      )
      .execute();

    return {
      currency: 'NGN',
      heldMinor: Number(owed?.heldMinor ?? 0),
      availableMinor: Number(owed?.availableMinor ?? 0),
      inPayoutMinor: Number(owed?.inPayoutMinor ?? 0),
      awaitingApproval: {
        count: Number(awaiting?.count ?? 0),
        totalMinor: Number(awaiting?.totalMinor ?? 0),
      },
      paystackBalanceMinor: await this.transfers.getNgnBalanceMinor(),
    };
  }
}
