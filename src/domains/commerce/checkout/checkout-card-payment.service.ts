import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { and, desc, eq } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db as DbType } from 'src/infrastructure/drizzle/types/drizzle';
import { defaultId } from 'src/infrastructure/drizzle/id';
import {
  bankAccounts,
  carts,
  checkoutPaymentAttempts,
  checkouts,
  stores,
} from 'src/infrastructure/drizzle/schema';
import {
  PaystackService,
  PaystackTransactionNotFoundException,
} from 'src/domains/billing/payment/services/paystack.service';
import { PaymentService } from 'src/domains/billing/payment/services/payment.service';
import { PaystackSubaccountsService } from 'src/domains/billing/payment/services/paystack-subaccounts.service';
import { NotificationsService } from 'src/domains/notification/in-app/notifications.service';
import { OrderPaidAdminNotificationService } from 'src/domains/notification/email/services/order-paid.service';
import { CheckoutService, StockShortfall } from './checkout.service';
import { CompleteCheckoutInput } from './input/complete-checkout.type';

type Attempt = typeof checkoutPaymentAttempts.$inferSelect;
type VerifiedCharge = Awaited<ReturnType<PaystackService['verifyTransaction']>>;

export type CardPaymentState =
  | { state: 'paid'; orderId: string }
  // Paid, but the store has to sort the order out by hand.
  | { state: 'received' }
  | { state: 'pending' }
  | { state: 'failed'; message: string | null };

// Paystack references are unique per account; the tail of the attempt's UUIDv7 is its random part.
export function attemptReference(attemptId: string): string {
  return `CHK-${attemptId.replace(/[^a-zA-Z0-9]/g, '').slice(-12)}`;
}

const CARD_PAYMENT: CompleteCheckoutInput = {
  paymentMethodType: 'gateway',
  paymentProvider: 'paystack',
  customerName: '',
  customerPhone: '',
};

const money = (currency: string, minor: number) =>
  `${currency} ${(minor / 100).toLocaleString('en-NG')}`;

/**
 * Card checkout without an order up front. The shopper pays against a
 * checkout payment attempt; the order exists only once Paystack confirms
 * that attempt was paid, through whichever arrives first of the shopper's
 * browser, the webhook or the reconcile sweep. All three call confirm().
 */
@Injectable()
export class CheckoutCardPaymentService {
  private readonly logger = new Logger(CheckoutCardPaymentService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: DbType,
    private readonly checkout: CheckoutService,
    private readonly paystack: PaystackService,
    private readonly payment: PaymentService,
    private readonly notifications: NotificationsService,
    private readonly orderPaidAdmin: OrderPaidAdminNotificationService,
    private readonly subaccounts: PaystackSubaccountsService,
  ) {}

  async start(
    companyId: string,
    storeId: string,
    checkoutId: string,
    input: { email?: string | null; callbackUrl?: string | null },
  ): Promise<{ reference: string; accessCode: string }> {
    return this.db.transaction(async (tx) => {
      // Locked so a double-tapped Pay can't start two payments.
      const [co] = await tx
        .select()
        .from(checkouts)
        .where(
          and(
            eq(checkouts.companyId, companyId),
            eq(checkouts.storeId, storeId),
            eq(checkouts.id, checkoutId),
          ),
        )
        .for('update')
        .execute();
      if (!co) throw new NotFoundException('Checkout not found');

      const email = input.email?.trim() || co.email;
      if (!email) {
        throw new BadRequestException(
          'An email address is needed to pay by card',
        );
      }

      const { totalMinor } = await this.checkout.assertCardPayableInTx(
        tx,
        companyId,
        co,
      );
      if (!(totalMinor > 0)) throw new BadRequestException('Nothing to pay');

      // Reopen the shopper's unpaid payment while it still charges the right amount; Paystack refuses a reference twice.
      const [open] = await tx
        .select()
        .from(checkoutPaymentAttempts)
        .where(
          and(
            eq(checkoutPaymentAttempts.companyId, companyId),
            eq(checkoutPaymentAttempts.checkoutId, checkoutId),
            eq(checkoutPaymentAttempts.status, 'open'),
          ),
        )
        .orderBy(desc(checkoutPaymentAttempts.createdAt))
        .limit(1)
        .execute();

      if (
        open?.accessCode &&
        open.amountMinor === totalMinor &&
        open.currency === co.currency &&
        (await this.settlesToCurrentAccount(tx, companyId, open))
      ) {
        return { reference: open.reference, accessCode: open.accessCode };
      }

      await tx
        .update(checkoutPaymentAttempts)
        .set({ status: 'superseded', updatedAt: new Date() })
        .where(
          and(
            eq(checkoutPaymentAttempts.companyId, companyId),
            eq(checkoutPaymentAttempts.checkoutId, checkoutId),
            eq(checkoutPaymentAttempts.status, 'open'),
          ),
        )
        .execute();

      // Recorded before Paystack hears of it, so a payment can never arrive for an attempt we have no row for.
      const id = defaultId();
      const reference = attemptReference(id);
      await tx
        .insert(checkoutPaymentAttempts)
        .values({
          id,
          companyId,
          storeId,
          checkoutId,
          provider: 'paystack',
          reference,
          amountMinor: totalMinor,
          currency: co.currency,
        })
        .execute();

      const init = await this.paystack.initializeTransaction({
        companyId,
        storeId,
        email,
        amount: totalMinor / 100,
        currency: co.currency,
        reference,
        callbackUrl: input.callbackUrl ?? undefined,
        metadata: { checkoutId, attemptId: id },
      });

      const accessCode = init.data.accessCode;
      if (!accessCode) {
        throw new BadRequestException('Paystack did not start the payment');
      }

      await tx
        .update(checkoutPaymentAttempts)
        .set({ accessCode })
        .where(eq(checkoutPaymentAttempts.id, id))
        .execute();

      // The "payment confirmed" email goes to the checkout's address.
      if (email !== co.email) {
        await tx
          .update(checkouts)
          .set({ email, updatedAt: new Date() })
          .where(eq(checkouts.id, checkoutId))
          .execute();
      }

      return { reference, accessCode };
    });
  }

  // A Paystack payment settles to the subaccount it was started with, so one started before the merchant changed payout account would pay the old bank.
  private async settlesToCurrentAccount(
    tx: any,
    companyId: string,
    open: Attempt,
  ): Promise<boolean> {
    const [payout] = await tx
      .select({ changedAt: bankAccounts.payoutDetailsChangedAt })
      .from(bankAccounts)
      .where(
        and(
          eq(bankAccounts.companyId, companyId),
          eq(bankAccounts.isPayoutAccount, true),
        ),
      )
      .limit(1)
      .execute();

    if (payout) return !payout.changedAt || open.createdAt > payout.changedAt;

    // No payout account: fine for an own-keys merchant, but a split merchant has stopped payouts and must not take this payment.
    return !(await this.subaccounts.usesSubaccount(companyId));
  }

  // The storefront's "did it go through?": the attempt must belong to this store's checkout.
  async status(
    companyId: string,
    storeId: string,
    checkoutId: string,
    reference: string,
  ): Promise<CardPaymentState> {
    const [attempt] = await this.db
      .select()
      .from(checkoutPaymentAttempts)
      .where(
        and(
          eq(checkoutPaymentAttempts.companyId, companyId),
          eq(checkoutPaymentAttempts.storeId, storeId),
          eq(checkoutPaymentAttempts.checkoutId, checkoutId),
          eq(checkoutPaymentAttempts.reference, reference),
        ),
      )
      .limit(1)
      .execute();
    if (!attempt) throw new NotFoundException('Payment not found');

    return this.confirm(attempt);
  }

  async confirmById(attemptId: string): Promise<CardPaymentState | null> {
    const [attempt] = await this.db
      .select()
      .from(checkoutPaymentAttempts)
      .where(eq(checkoutPaymentAttempts.id, attemptId))
      .limit(1)
      .execute();
    return attempt ? this.confirm(attempt) : null;
  }

  async confirm(attempt: Attempt): Promise<CardPaymentState> {
    if (attempt.status === 'paid' && attempt.orderId) {
      return { state: 'paid', orderId: attempt.orderId };
    }
    if (attempt.status === 'duplicate' && attempt.orderId) {
      return { state: 'paid', orderId: attempt.orderId };
    }
    if (attempt.status === 'needs_review') return { state: 'received' };

    let charge: VerifiedCharge;
    try {
      // With the store's own credentials: an Enterprise store's checkout can't be paid by a charge on our account.
      charge = await this.paystack.verifyTransaction(
        attempt.companyId,
        attempt.storeId,
        attempt.reference,
      );
    } catch (err) {
      if (err instanceof PaystackTransactionNotFoundException) {
        return { state: 'pending' };
      }
      throw err;
    }

    if (!charge.verified) {
      return charge.status === 'failed'
        ? { state: 'failed', message: charge.gatewayResponse ?? null }
        : { state: 'pending' };
    }

    this.assertChargeIsAttempt(attempt, charge);
    await this.paystack.assertPaidToCompany(attempt.companyId, charge.raw);

    const [co] = await this.db
      .select({
        total: checkouts.total,
        convertedOrderId: carts.convertedOrderId,
      })
      .from(checkouts)
      .innerJoin(carts, eq(carts.id, checkouts.cartId))
      .where(eq(checkouts.id, attempt.checkoutId))
      .limit(1)
      .execute();
    if (!co) {
      return this.holdForReview(attempt, charge, 'its checkout is gone');
    }

    if (co.convertedOrderId && co.convertedOrderId !== attempt.orderId) {
      return this.markDuplicate(attempt, charge, co.convertedOrderId);
    }

    if (!co.convertedOrderId) {
      // The shopper changed the cart after starting this payment, then paid it anyway.
      if (
        attempt.status === 'superseded' ||
        Math.round(Number(co.total) * 100) !== attempt.amountMinor
      ) {
        return this.holdForReview(
          attempt,
          charge,
          'the checkout no longer matches what was paid',
        );
      }
    }

    let createdHere = false;
    let order: any;
    try {
      order = await this.checkout.complete(
        attempt.companyId,
        attempt.checkoutId,
        CARD_PAYMENT,
        undefined,
        undefined,
        {
          paid: {
            onOrderCreated: async (tx, created) => {
              createdHere = true;
              await tx
                .update(checkoutPaymentAttempts)
                .set({ orderId: created.id, updatedAt: new Date() })
                .where(eq(checkoutPaymentAttempts.id, attempt.id))
                .execute();
            },
          },
        },
      );
    } catch (err) {
      if (err instanceof BadRequestException) {
        return this.holdForReview(
          attempt,
          charge,
          `the order couldn't be created (${err.message})`,
        );
      }
      throw err;
    }

    // Another confirmation of this same payment may have created the order a moment ago.
    if (!createdHere) {
      const [now] = await this.db
        .select({ orderId: checkoutPaymentAttempts.orderId })
        .from(checkoutPaymentAttempts)
        .where(eq(checkoutPaymentAttempts.id, attempt.id))
        .limit(1)
        .execute();
      if (now?.orderId !== order.id) {
        return this.markDuplicate(attempt, charge, order.id);
      }
    }

    return this.recordPayment(attempt, charge, order, order.shortfalls ?? []);
  }

  private assertChargeIsAttempt(attempt: Attempt, charge: VerifiedCharge) {
    const metadata = charge.raw?.metadata ?? {};
    const amountMinor = Math.round(Number(charge.amount ?? 0) * 100);
    const currency = charge.currency ?? attempt.currency;

    if (
      metadata.attemptId !== attempt.id ||
      metadata.checkoutId !== attempt.checkoutId ||
      amountMinor !== attempt.amountMinor ||
      currency !== attempt.currency
    ) {
      this.logger.error(
        `[CardPayment][ALERT] ${attempt.reference} paid ${money(currency, amountMinor)} for ${JSON.stringify(metadata)}, not attempt ${attempt.id}; refusing it`,
      );
      throw new BadRequestException(
        'This payment does not match the checkout.',
      );
    }
  }

  private async recordPayment(
    attempt: Attempt,
    charge: VerifiedCharge,
    order: { id: string },
    shortfalls: StockShortfall[],
  ): Promise<CardPaymentState> {
    let finalized: any;
    try {
      finalized = await this.payment.finalizeGatewayPaymentForOrder({
        companyId: attempt.companyId,
        storeId: attempt.storeId,
        orderId: order.id,
        provider: 'paystack',
        providerRef: attempt.reference,
        providerEventId: null,
        amountMinor: attempt.amountMinor,
        currency: attempt.currency,
        paidAt: charge.paidAt ?? null,
        // Where the money actually went. Captured now because Paystack is
        // the only other record of it.
        platformFeeMinor: charge.split.platformFeeMinor,
        gatewayFeeMinor: charge.split.gatewayFeeMinor,
        merchantSettledMinor: charge.split.merchantSettledMinor,
        settlementModel: charge.split.settlementModel,
        meta: {
          checkoutId: attempt.checkoutId,
          attemptId: attempt.id,
          gatewayResponse: charge.gatewayResponse ?? null,
          channel: charge.channel ?? null,
          authorization: charge.authorization ?? null,
          customer: charge.customer ?? null,
          raw: charge.raw ?? null,
        },
        confirmedByUserId: null,
      });
    } catch (err) {
      if (err instanceof BadRequestException) {
        return this.holdForReview(
          attempt,
          charge,
          `the payment couldn't be recorded on order ${order.id} (${err.message})`,
        );
      }
      throw err;
    }

    await this.db
      .update(checkoutPaymentAttempts)
      .set({
        status: 'paid',
        orderId: order.id,
        paidAt: charge.paidAt ? new Date(charge.paidAt) : new Date(),
        updatedAt: new Date(),
      })
      .where(eq(checkoutPaymentAttempts.id, attempt.id))
      .execute();

    // The browser, the webhook and the sweep can all land here for one payment; only the first emails.
    if (!finalized?.alreadyProcessed) {
      await this.emailMerchant(attempt, charge, order.id);

      if (shortfalls.length > 0) {
        await this.notify(attempt, {
          type: 'stock_oversold',
          title: 'Paid order is short of stock',
          body: `An order was paid for after ${shortfalls.length} item(s) sold out. Restock or refund.`,
          data: { orderId: order.id, shortfalls },
        });
      }
    }

    return { state: 'paid', orderId: order.id };
  }

  private async markDuplicate(
    attempt: Attempt,
    charge: VerifiedCharge,
    orderId: string,
  ): Promise<CardPaymentState> {
    await this.db
      .update(checkoutPaymentAttempts)
      .set({
        status: 'duplicate',
        orderId,
        paidAt: charge.paidAt ? new Date(charge.paidAt) : new Date(),
        updatedAt: new Date(),
      })
      .where(eq(checkoutPaymentAttempts.id, attempt.id))
      .execute();

    if (attempt.status !== 'duplicate') {
      this.logger.error(
        `[CardPayment][ALERT] ${attempt.reference} paid a second time for order ${orderId}`,
      );
      await this.notify(attempt, {
        type: 'payment_received',
        title: 'Duplicate card payment — refund needed',
        body: `This order was already paid. A second payment of ${money(attempt.currency, attempt.amountMinor)} (Paystack ${attempt.reference}) came in for the same checkout; refund it in Paystack.`,
        data: { orderId, reference: attempt.reference },
      });
    }

    return { state: 'paid', orderId };
  }

  private async holdForReview(
    attempt: Attempt,
    charge: VerifiedCharge,
    reason: string,
  ): Promise<CardPaymentState> {
    await this.db
      .update(checkoutPaymentAttempts)
      .set({
        status: 'needs_review',
        paidAt: charge.paidAt ? new Date(charge.paidAt) : new Date(),
        updatedAt: new Date(),
      })
      .where(eq(checkoutPaymentAttempts.id, attempt.id))
      .execute();

    this.logger.error(
      `[CardPayment][ALERT] ${attempt.reference} was paid but ${reason}`,
    );
    await this.notify(attempt, {
      type: 'payment_received',
      title: 'Card payment needs your attention',
      body: `A shopper paid ${money(attempt.currency, attempt.amountMinor)} (Paystack ${attempt.reference}), but ${reason}. Create the order by hand or refund the payment.`,
      data: { checkoutId: attempt.checkoutId, reference: attempt.reference },
    });

    return { state: 'received' };
  }

  private async notify(
    attempt: Attempt,
    input: {
      type: 'payment_received' | 'stock_oversold';
      title: string;
      body: string;
      data: Record<string, any>;
    },
  ) {
    await this.notifications
      .create({
        companyId: attempt.companyId,
        storeId: attempt.storeId,
        channel: 'both',
        ...input,
      })
      .catch((err) =>
        this.logger.error(
          `[CardPayment] couldn't notify about ${attempt.reference}`,
          err instanceof Error ? err.stack : String(err),
        ),
      );
  }

  private async emailMerchant(
    attempt: Attempt,
    charge: VerifiedCharge,
    orderId: string,
  ) {
    const [store] = await this.db
      .select({ storeEmail: stores.storeEmail, name: stores.name })
      .from(stores)
      .where(eq(stores.id, attempt.storeId))
      .limit(1)
      .execute();

    if (!store?.storeEmail) {
      this.logger.warn(
        `[CardPayment] store ${attempt.storeId} has no email for the order-paid notice`,
      );
      return;
    }

    await this.orderPaidAdmin
      .sendOrderPaidAdminEmail({
        toEmail: store.storeEmail,
        orderId,
        reference: attempt.reference,
        amount: attempt.amountMinor / 100,
        currency: attempt.currency,
        channel: charge.channel ?? null,
        paidAt: charge.paidAt ?? null,
        storeName: store.name ?? undefined,
      })
      .catch((err) =>
        this.logger.error(
          `[CardPayment] order-paid email for ${orderId} failed`,
          err instanceof Error ? err.stack : String(err),
        ),
      );
  }
}
