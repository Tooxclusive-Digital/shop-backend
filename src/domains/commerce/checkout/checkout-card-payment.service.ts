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
  checkoutItems,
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
import {
  SalescentaSession,
  StripeSalescentaService,
} from 'src/domains/billing/payment/services/stripe-salescenta.service';
import { ExchangeRatesService } from 'src/domains/fx/exchange-rates.service';
import { MerchantWalletService } from 'src/domains/billing/wallet/merchant-wallet.service';
import { CheckoutService, StockShortfall } from './checkout.service';
import { NotificationPreferencesService } from 'src/domains/notification/preferences/notification-preferences.service';
import { CompleteCheckoutInput } from './input/complete-checkout.type';
import {
  PresentmentQuote,
  QuoteLine,
  quoteCheckout,
} from './helpers/presentment.helper';

type Attempt = typeof checkoutPaymentAttempts.$inferSelect;
type CheckoutRow = typeof checkouts.$inferSelect;
type VerifiedCharge = Awaited<ReturnType<PaystackService['verifyTransaction']>>;

/** A paid charge, from either provider, in the attempt's currency. */
type ProviderCharge = {
  amountMinor: number;
  currency: string;
  paidAt: string | null;
  metadata: Record<string, any>;
  channel: string | null;
  gatewayResponse: string | null;
  raw: unknown;
  paystack?: VerifiedCharge;
  stripe?: SalescentaSession;
};

type FetchedCharge =
  | { state: 'pending' }
  | { state: 'failed'; message: string | null }
  | { state: 'paid'; charge: ProviderCharge };

const PROVIDER_LABEL: Record<string, string> = {
  paystack: 'Paystack',
  stripe: 'Stripe',
};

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

// The amount the order and its payment are recorded in: the store's
// currency. Equal to what was charged unless the shopper paid in another.
const storeAmount = (attempt: Attempt) => ({
  amountMinor: attempt.storeAmountMinor ?? attempt.amountMinor,
  currency: attempt.storeCurrency ?? attempt.currency,
});

/**
 * Card checkout without an order up front. The shopper pays against a
 * checkout payment attempt; the order exists only once the provider confirms
 * that attempt was paid, through whichever arrives first of the shopper's
 * browser, the webhook or the reconcile sweep. All three call confirm().
 *
 * Two providers: Paystack in the store's own currency, with the merchant as
 * the seller; and Stripe on SalesCenta's account when the shopper pays in
 * another currency, with SalesCenta as the seller (docs/sell-abroad/plan.md).
 * A Stripe attempt locks the store-currency total and rate it was converted
 * at; the order and its payment are recorded in the store's currency.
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
    private readonly stripe: StripeSalescentaService,
    private readonly rates: ExchangeRatesService,
    private readonly wallet: MerchantWalletService,
    private readonly notificationPrefs: NotificationPreferencesService,
  ) {}

  /**
   * The checkout converted into `currency`, at the rate a Stripe payment
   * would charge — what the storefront shows on its checkout page.
   */
  async quote(
    companyId: string,
    storeId: string,
    checkoutId: string,
    currency: string,
  ): Promise<PresentmentQuote & { ratesUpdatedAt: string }> {
    const [co] = (await this.db
      .select()
      .from(checkouts)
      .where(
        and(
          eq(checkouts.companyId, companyId),
          eq(checkouts.storeId, storeId),
          eq(checkouts.id, checkoutId),
        ),
      )
      .limit(1)
      .execute()) as CheckoutRow[];
    if (!co) throw new NotFoundException('Checkout not found');

    const { rate, updatedAt } = await this.chargeRate(this.db, co, currency);
    const lines = await this.quoteLines(this.db, companyId, co.id);
    return {
      ...quoteCheckout(co, lines, co.currency, currency.toUpperCase(), rate),
      ratesUpdatedAt: updatedAt.toISOString(),
    };
  }

  /**
   * Starts a Stripe payment to SalesCenta in the shopper's currency and
   * returns the Stripe Checkout page to send them to. Like start(), the
   * amount is the server's, and an unpaid payment for the same amount is
   * reopened rather than duplicated.
   */
  async startStripe(
    companyId: string,
    storeId: string,
    checkoutId: string,
    input: { email?: string | null; currency: string; returnUrl: string },
  ): Promise<{ reference: string; url: string }> {
    const currency = input.currency?.trim().toUpperCase();
    if (!currency) throw new BadRequestException('currency is required');
    if (!/^https?:\/\//i.test(input.returnUrl ?? '')) {
      throw new BadRequestException('returnUrl must be an http(s) URL');
    }

    return this.db.transaction(async (tx) => {
      // Locked so a double-tapped Pay can't start two payments.
      const [co] = (await tx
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
        .execute()) as CheckoutRow[];
      if (!co) throw new NotFoundException('Checkout not found');
      if (currency === co.currency) {
        throw new BadRequestException(
          `This store's checkout is already in ${currency}`,
        );
      }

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

      const { rate } = await this.chargeRate(tx, co, currency);
      const lines = await this.quoteLines(tx, companyId, co.id);
      const quote = quoteCheckout(co, lines, co.currency, currency, rate);
      if (quote.storeTotalMinor !== totalMinor || !(quote.totalMinor > 0)) {
        throw new BadRequestException(
          'The checkout total changed. Please try again.',
        );
      }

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

      // The same checkout at the same price in the same currency: send the
      // shopper back to the Stripe page they already have, while it's open.
      if (
        open?.provider === 'stripe' &&
        open.accessCode &&
        open.currency === currency &&
        open.amountMinor === quote.totalMinor &&
        open.storeAmountMinor === quote.storeTotalMinor
      ) {
        const session = await this.stripe.retrieveCheckoutSession(
          open.accessCode,
        );
        if (session.state === 'open' && session.url) {
          return { reference: open.reference, url: session.url };
        }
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

      // Recorded before Stripe hears of it, as with Paystack.
      const id = defaultId();
      const reference = attemptReference(id);
      await tx
        .insert(checkoutPaymentAttempts)
        .values({
          id,
          companyId,
          storeId,
          checkoutId,
          provider: 'stripe',
          reference,
          amountMinor: quote.totalMinor,
          currency,
          storeAmountMinor: quote.storeTotalMinor,
          storeCurrency: co.currency,
          fxRate: String(rate),
        })
        .execute();

      const [store] = await tx
        .select({ name: stores.name })
        .from(stores)
        .where(eq(stores.id, storeId))
        .limit(1)
        .execute();

      const separator = input.returnUrl.includes('?') ? '&' : '?';
      const session = await this.stripe.createCheckoutSession({
        amountMinor: quote.totalMinor,
        currency,
        customerEmail: email,
        productName: store?.name ? `Order from ${store.name}` : 'Your order',
        successUrl: `${input.returnUrl}${separator}reference=${reference}`,
        cancelUrl: input.returnUrl,
        metadata: { companyId, storeId, checkoutId, attemptId: id },
      });
      if (!session.url) {
        throw new BadRequestException('Stripe did not start the payment');
      }

      await tx
        .update(checkoutPaymentAttempts)
        .set({ accessCode: session.id })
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

      return { reference, url: session.url };
    });
  }

  // The rate this store charges at in `currency`, or why it can't.
  /** The checkout's lines, which the quote prices one by one. */
  private async quoteLines(
    db: any,
    companyId: string,
    checkoutId: string,
  ): Promise<QuoteLine[]> {
    return db
      .select({
        unitPrice: checkoutItems.unitPrice,
        quantity: checkoutItems.quantity,
      })
      .from(checkoutItems)
      .where(
        and(
          eq(checkoutItems.companyId, companyId),
          eq(checkoutItems.checkoutId, checkoutId),
        ),
      )
      .execute();
  }

  private async chargeRate(
    db: any,
    co: { storeId: string; currency: string },
    currency: string,
  ) {
    const [store] = await db
      .select({ supportedCurrencies: stores.supportedCurrencies })
      .from(stores)
      .where(eq(stores.id, co.storeId))
      .limit(1)
      .execute();

    const found = await this.rates.getChargeRate(
      co.currency,
      store?.supportedCurrencies,
      currency,
    );
    if (!found) {
      throw new BadRequestException(
        `Paying in ${currency.toUpperCase()} isn't available for this store right now`,
      );
    }
    return found;
  }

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

    const fetched = await this.fetchCharge(attempt);
    if (fetched.state !== 'paid') return fetched;
    const charge = fetched.charge;

    this.assertChargeIsAttempt(attempt, charge);
    if (charge.paystack) {
      await this.paystack.assertPaidToCompany(
        attempt.companyId,
        charge.paystack.raw,
      );
    }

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
        Math.round(Number(co.total) * 100) !== storeAmount(attempt).amountMinor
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
        { ...CARD_PAYMENT, paymentProvider: attempt.provider },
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

  // Asks the attempt's provider whether it was paid.
  private async fetchCharge(attempt: Attempt): Promise<FetchedCharge> {
    if (attempt.provider === 'stripe') {
      if (!attempt.accessCode) return { state: 'pending' };
      const session = await this.stripe.retrieveCheckoutSession(
        attempt.accessCode,
      );
      if (session.state === 'expired') {
        return {
          state: 'failed',
          message: 'The payment page expired before it was paid',
        };
      }
      if (session.state !== 'paid') return { state: 'pending' };
      return {
        state: 'paid',
        charge: {
          amountMinor: session.amountMinor,
          currency: session.currency,
          paidAt: session.paidAt,
          metadata: session.metadata,
          channel: 'card',
          gatewayResponse: null,
          raw: session.raw,
          stripe: session,
        },
      };
    }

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

    return {
      state: 'paid',
      charge: {
        amountMinor: Math.round(Number(charge.amount ?? 0) * 100),
        currency: charge.currency ?? attempt.currency,
        paidAt: charge.paidAt ?? null,
        metadata: charge.raw?.metadata ?? {},
        channel: charge.channel ?? null,
        gatewayResponse: charge.gatewayResponse ?? null,
        raw: charge.raw ?? null,
        paystack: charge,
      },
    };
  }

  private assertChargeIsAttempt(attempt: Attempt, charge: ProviderCharge) {
    const { metadata, amountMinor, currency } = charge;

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
    charge: ProviderCharge,
    order: { id: string },
    shortfalls: StockShortfall[],
  ): Promise<CardPaymentState> {
    let finalized: any;
    try {
      finalized = await this.payment.finalizeGatewayPaymentForOrder({
        companyId: attempt.companyId,
        storeId: attempt.storeId,
        orderId: order.id,
        provider: attempt.provider,
        providerRef: attempt.reference,
        providerEventId: null,
        // In the store's currency, as the order is. A Stripe payment's actual
        // charge (another currency, to SalesCenta) is kept in meta.charged.
        ...storeAmount(attempt),
        paidAt: charge.paidAt ?? null,
        // Where the money actually went. Captured now because Paystack is
        // the only other record of it. A Stripe payment went to SalesCenta,
        // who owes the merchant their share separately.
        platformFeeMinor: charge.paystack?.split.platformFeeMinor ?? null,
        gatewayFeeMinor: charge.paystack?.split.gatewayFeeMinor ?? null,
        merchantSettledMinor:
          charge.paystack?.split.merchantSettledMinor ?? null,
        settlementModel: charge.paystack
          ? charge.paystack.split.settlementModel
          : 'platform_seller',
        meta: {
          checkoutId: attempt.checkoutId,
          attemptId: attempt.id,
          gatewayResponse: charge.gatewayResponse ?? null,
          channel: charge.channel ?? null,
          authorization: charge.paystack?.authorization ?? null,
          customer: charge.paystack?.customer ?? null,
          ...(charge.stripe
            ? {
                charged: {
                  currency: attempt.currency,
                  amountMinor: attempt.amountMinor,
                  fxRate: attempt.fxRate,
                },
                stripe: {
                  sessionId: charge.stripe.id,
                  paymentIntentId: charge.stripe.paymentIntentId,
                },
              }
            : {}),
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

    // SalesCenta took this payment as the seller, so it now owes the
    // merchant their share. Held in their wallet until the order has been
    // fulfilled for the hold period; idempotent per payment.
    if (charge.stripe && finalized?.paymentId) {
      await this.wallet
        .creditSale({
          companyId: attempt.companyId,
          storeId: attempt.storeId,
          orderId: order.id,
          paymentId: finalized.paymentId,
          ...storeAmount(attempt),
        })
        .catch((err) =>
          this.logger.error(
            `[CardPayment][ALERT] ${attempt.reference} paid but not credited to the merchant's wallet`,
            err instanceof Error ? err.stack : String(err),
          ),
        );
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
    charge: ProviderCharge,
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
        body: `This order was already paid. A second payment of ${money(attempt.currency, attempt.amountMinor)} (${PROVIDER_LABEL[attempt.provider] ?? attempt.provider} ${attempt.reference}) came in for the same checkout; ${attempt.provider === 'stripe' ? 'SalesCenta will refund it' : 'refund it in Paystack'}.`,
        data: { orderId, reference: attempt.reference },
      });
    }

    return { state: 'paid', orderId };
  }

  private async holdForReview(
    attempt: Attempt,
    charge: ProviderCharge,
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
      body: `A shopper paid ${money(attempt.currency, attempt.amountMinor)} (${PROVIDER_LABEL[attempt.provider] ?? attempt.provider} ${attempt.reference}), but ${reason}. ${attempt.provider === 'stripe' ? 'Create the order by hand, or ask SalesCenta to refund the payment.' : 'Create the order by hand or refund the payment.'}`,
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
    charge: ProviderCharge,
    orderId: string,
  ) {
    const [store] = await this.db
      .select({ name: stores.name })
      .from(stores)
      .where(eq(stores.id, attempt.storeId))
      .limit(1)
      .execute();

    // The store's email and everyone on its list who wants order emails.
    const recipients = await this.notificationPrefs.storeEmailRecipients(
      attempt.storeId,
      'orders',
    );
    if (!recipients.length) {
      this.logger.warn(
        `[CardPayment] store ${attempt.storeId} has no email for the order-paid notice`,
      );
      return;
    }

    for (const toEmail of recipients) {
      await this.orderPaidAdmin
        .sendOrderPaidAdminEmail({
          toEmail,
          orderId,
          reference: attempt.reference,
          // What the merchant sold it for, in their own currency.
          amount: storeAmount(attempt).amountMinor / 100,
          currency: storeAmount(attempt).currency,
          channel: charge.channel ?? null,
          paidAt: charge.paidAt ?? null,
          storeName: store?.name ?? undefined,
        })
        .catch((err) =>
          this.logger.error(
            `[CardPayment] order-paid email for ${orderId} failed`,
            err instanceof Error ? err.stack : String(err),
          ),
        );
    }
  }
}
