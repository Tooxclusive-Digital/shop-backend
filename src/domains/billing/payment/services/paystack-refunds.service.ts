import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';

import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db as DbType } from 'src/infrastructure/drizzle/types/drizzle';
import { payments } from 'src/infrastructure/drizzle/schema';

/**
 * Records Paystack refund events against the payment they reverse.
 *
 * Previously none of `refund.pending`, `refund.processed` or `refund.failed`
 * were handled at all, so a refund was invisible here — the first sign of one
 * was a settlement that didn't match expectations.
 *
 * This matters more under the subaccount model than it did before. On a split
 * transaction the merchant's share has already been settled to their own bank
 * account, so a refund is clawed back from their future settlements — and if
 * they have none, Paystack looks to us, since we are the account holder.
 * Knowing a refund happened, and what our share of it was, is the difference
 * between spotting that and discovering it in a balance discrepancy.
 *
 * Deliberately records rather than reverses: it does not restock, re-open an
 * order, or issue anything. Those are decisions with side effects a merchant
 * should make, not a webhook.
 */
@Injectable()
export class PaystackRefundsService {
  private readonly logger = new Logger(PaystackRefundsService.name);

  constructor(@Inject(DRIZZLE) private readonly db: DbType) {}

  /**
   * @param status Paystack's refund lifecycle stage — 'pending', 'processing',
   *   'processed' or 'failed'. Stored as-is; only 'processed' means money has
   *   actually moved.
   */
  async recordRefundEvent(input: {
    transactionReference: string;
    status: string;
    amountMinor: number | null;
    currency: string | null;
    refundReference?: string | null;
    raw?: unknown;
  }) {
    const { transactionReference, status } = input;

    if (!transactionReference) {
      this.logger.warn('[PaystackRefunds] event with no transaction reference');
      return { matched: false };
    }

    // The refund names the ORIGINAL transaction, which is what we stored as
    // providerRef when the payment settled.
    const [payment] = await this.db
      .select({
        id: payments.id,
        companyId: payments.companyId,
        amountMinor: payments.amountMinor,
        platformFeeMinor: payments.platformFeeMinor,
        meta: payments.meta,
      })
      .from(payments)
      .where(
        and(
          eq(payments.provider, 'paystack'),
          eq(payments.providerRef, transactionReference),
        ),
      )
      .limit(1)
      .execute();

    if (!payment) {
      // Not necessarily wrong: subscription billing and payment links live in
      // their own tables, so a refund there won't match here.
      this.logger.warn(
        `[PaystackRefunds] no payment row for transaction ${transactionReference}`,
      );
      return { matched: false };
    }

    const existingMeta = (payment.meta ?? {}) as Record<string, unknown>;
    const history = Array.isArray(existingMeta.refunds)
      ? (existingMeta.refunds as unknown[])
      : [];

    await this.db
      .update(payments)
      .set({
        meta: {
          ...existingMeta,
          // Appended, not replaced — a refund moves through several states
          // and a partial refund can happen more than once.
          refunds: [
            ...history,
            {
              status,
              amountMinor: input.amountMinor,
              currency: input.currency,
              refundReference: input.refundReference ?? null,
              recordedAt: new Date().toISOString(),
            },
          ],
        },
      } as any)
      .where(eq(payments.id, payment.id))
      .execute();

    if (status === 'processed') {
      // Our own exposure, stated plainly in the log: on a split transaction
      // this is the cut being clawed back from us.
      this.logger.warn(
        `[PaystackRefunds] refund PROCESSED for payment ${payment.id} ` +
          `(company ${payment.companyId}, ${input.amountMinor ?? '?'} of ${payment.amountMinor}` +
          `${payment.platformFeeMinor !== null ? `, our fee was ${payment.platformFeeMinor}` : ''})`,
      );
    } else {
      this.logger.log(
        `[PaystackRefunds] refund ${status} for payment ${payment.id}`,
      );
    }

    return { matched: true, paymentId: payment.id };
  }
}
