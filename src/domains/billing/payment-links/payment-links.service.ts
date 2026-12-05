import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, eq, desc, isNull, or, sql } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { AuditLogService } from 'src/infrastructure/audit/audit-log.service';
import { db as DbType } from 'src/infrastructure/drizzle/types/drizzle';
import {
  paymentLinks,
  payments,
  bankAccounts,
} from 'src/infrastructure/drizzle/schema';
import { nanoid } from 'nanoid';
import { CreatePaymentLinkInput } from './input/create-payment-link.type';
import { UpdatePaymentLinkInput } from './input/update-payment-link.type';
import { StoresService } from 'src/domains/commerce/stores/stores.service';
import { PaymentMethodsService } from 'src/domains/billing/payment/services/payment-methods.service';
import { PaystackService } from 'src/domains/billing/payment/services/paystack.service';

// Our initiate charges a link's exact amount in its currency and tags it with the link's id; a charge missing any of those wasn't made for this link.
export function chargePaysLink(
  link: { id: string; amountMinor: number; currency: string },
  charge: {
    reference: string;
    metadata: any;
    amountMinor: number;
    currency: string | null;
  },
): boolean {
  const linkId =
    charge.metadata?.paymentLinkId ??
    /^pl_([0-9a-f-]{36})_/.exec(charge.reference)?.[1] ??
    null;

  return (
    linkId === link.id &&
    charge.amountMinor >= Number(link.amountMinor) &&
    (charge.currency ?? link.currency).toUpperCase() ===
      link.currency.toUpperCase()
  );
}

@Injectable()
export class PaymentLinksService {
  private readonly logger = new Logger(PaymentLinksService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: DbType,
    private readonly stores: StoresService,
    private readonly paymentMethods: PaymentMethodsService,
    private readonly audit: AuditLogService,
    private readonly paystack: PaystackService,
  ) {}

  /**
   * Records a Paystack charge as payment for this link, once Paystack itself
   * confirms it using the link's store credentials. The reference comes from
   * whoever holds the link (verify page) or from a webhook, and every split
   * merchant's charges live on our one Paystack account.
   */
  async confirmPaystackPayment(
    link: typeof paymentLinks.$inferSelect,
    reference: string,
    source: 'verify' | 'webhook',
    providerEventId: string | null = null,
  ) {
    const result = await this.paystack.verifyTransaction(
      link.companyId,
      link.storeId,
      reference,
    );
    if (!result.verified) return result;

    const amountMinor =
      typeof result.amount === 'number' ? Math.round(result.amount * 100) : 0;

    if (
      !chargePaysLink(link, {
        reference: result.reference,
        metadata: result.raw?.metadata,
        amountMinor,
        currency: result.currency,
      })
    ) {
      this.logger.error(
        `[PaymentLinks][ALERT] ${result.reference} (${result.currency} ${amountMinor}) was offered as payment for link ${link.id}; refusing it`,
      );
      throw new BadRequestException('This payment is not for this link.');
    }
    await this.paystack.assertPaidToCompany(link.companyId, result.raw);

    // Idempotent on providerRef, so the verify page and the webhook can both land.
    await this.recordPayment({
      linkId: link.id,
      companyId: link.companyId,
      storeId: link.storeId,
      provider: 'paystack',
      providerRef: result.reference,
      providerEventId,
      amountMinor,
      currency: result.currency ?? link.currency,
      paidAt: result.paidAt,
      email: result.customer?.email ?? null,
      meta: {
        channel: result.channel ?? null,
        gatewayResponse: result.gatewayResponse ?? null,
        authorization: result.authorization ?? null,
        customer: result.customer ?? null,
        source,
      },
    });

    return result;
  }

  // Every merchant has their own storefront domain — a payment link must
  // resolve against *that* store's domain, never a single hardcoded/env
  // base URL (same class of bug fixed earlier for order-confirmation
  // emails: NEXT_STOREFRONT_URL was a single global var that couldn't be
  // correct for more than one store).
  private async withPayUrl<T extends { companyId: string; storeId: string }>(
    link: T,
  ): Promise<T & { payUrl: string | null }> {
    const { url } = await this.stores.getPrimaryStoreUrl(
      link.companyId,
      link.storeId,
    );
    return {
      ...link,
      payUrl: url ? `${url}/pay/${(link as any).token}` : null,
    };
  }

  async create(companyId: string, userId: string, dto: CreatePaymentLinkInput) {
    if (!dto.storeId) throw new BadRequestException('storeId is required');

    const token = nanoid(12);
    // Human-quotable reference (support calls, receipts) — same style as
    // subscription/topup billing references, not the internal token.
    const reference = `PL-${nanoid(12).toUpperCase()}`;

    const [link] = await this.db
      .insert(paymentLinks)
      .values({
        companyId,
        storeId: dto.storeId,
        token,
        reference,
        title: dto.title,
        description: dto.description,
        currency: dto.currency,
        amountMinor: dto.amountMinor,
        maxUses: dto.maxUses ?? null,
        expiresAt: dto.expiresAt ? new Date(dto.expiresAt) : null,
        createdByUserId: userId,
      })
      .returning();

    // A payment link is a request for money sent outside the system — worth
    // a record of who created it and for how much, since the link outlives
    // the session that made it.
    await this.audit.logAction({
      action: 'create',
      entity: 'payment_link',
      entityId: link.id,
      userId,
      companyId,
      details: `Created payment link for ${link.currency} ${(Number(link.amountMinor) / 100).toFixed(2)}`,
      changes: {
        title: link.title,
        amountMinor: link.amountMinor,
        currency: link.currency,
        storeId: link.storeId,
      },
    });

    return link;
  }

  // Usage signal for the admin nav's progressive disclosure — "has this
  // merchant ever created a payment link" — not a full listing, just a
  // cheap count.
  async count(companyId: string, storeId?: string): Promise<number> {
    const [{ count }] = await this.db
      .select({ count: sql<number>`count(*)` })
      .from(paymentLinks)
      .where(
        storeId
          ? and(
              eq(paymentLinks.companyId, companyId),
              eq(paymentLinks.storeId, storeId),
            )
          : eq(paymentLinks.companyId, companyId),
      );

    return Number(count ?? 0);
  }

  async list(companyId: string, storeId?: string) {
    const rows = await this.db
      .select()
      .from(paymentLinks)
      .where(
        storeId
          ? and(
              eq(paymentLinks.companyId, companyId),
              eq(paymentLinks.storeId, storeId),
            )
          : eq(paymentLinks.companyId, companyId),
      )
      .orderBy(desc(paymentLinks.createdAt));

    return Promise.all(rows.map((row) => this.withPayUrl(row)));
  }

  async getById(companyId: string, id: string) {
    const [link] = await this.db
      .select()
      .from(paymentLinks)
      .where(
        and(eq(paymentLinks.id, id), eq(paymentLinks.companyId, companyId)),
      );

    if (!link) throw new NotFoundException('Payment link not found');
    return this.withPayUrl(link);
  }

  /** Payments recorded against a link — payment-link payments have neither
   * orderId nor invoiceId, so the generic admin payments list (filtered by
   * those) can never surface them; this is the only way to see what a
   * link has actually collected. */
  async getPayments(companyId: string, id: string) {
    // ensure link belongs to company (throws if not)
    await this.getById(companyId, id);

    return this.db
      .select()
      .from(payments)
      .where(
        and(
          eq(payments.companyId, companyId),
          sql`${payments.meta} ->> 'paymentLinkId' = ${id}` as any,
        ),
      )
      .orderBy(desc(payments.createdAt));
  }

  async getByToken(token: string) {
    const [link] = await this.db
      .select()
      .from(paymentLinks)
      .where(eq(paymentLinks.token, token));

    if (!link) throw new NotFoundException('Payment link not found');

    if (link.status !== 'active') {
      throw new ForbiddenException('This payment link is no longer active');
    }

    if (link.expiresAt && link.expiresAt < new Date()) {
      throw new ForbiddenException('This payment link has expired');
    }

    if (link.maxUses !== null && link.usedCount >= link.maxUses) {
      throw new ForbiddenException(
        'This payment link has reached its usage limit',
      );
    }

    return link;
  }

  async getByIdRaw(id: string) {
    const [link] = await this.db
      .select()
      .from(paymentLinks)
      .where(eq(paymentLinks.id, id));
    return link ?? null;
  }

  /** Like getByToken, but skips the active/expired/maxUses guards — for
   * post-payment paths (verify, webhook) where the payment that just
   * succeeded may be exactly what pushed the link to its usage limit. A
   * link that's now "used up" must still resolve here so the payment
   * that used it up can be recorded. */
  async getByIdFromToken(token: string) {
    const [link] = await this.db
      .select()
      .from(paymentLinks)
      .where(eq(paymentLinks.token, token));

    if (!link) throw new NotFoundException('Payment link not found');
    return link;
  }

  async update(companyId: string, id: string, dto: UpdatePaymentLinkInput) {
    const link = await this.getById(companyId, id);

    const [updated] = await this.db
      .update(paymentLinks)
      .set({
        ...(dto.title !== undefined && { title: dto.title }),
        ...(dto.description !== undefined && { description: dto.description }),
        ...(dto.status !== undefined && { status: dto.status }),
        ...(dto.maxUses !== undefined && { maxUses: dto.maxUses }),
        ...('expiresAt' in dto && {
          expiresAt: dto.expiresAt ? new Date(dto.expiresAt) : null,
        }),
        updatedAt: new Date(),
      })
      .where(eq(paymentLinks.id, link.id))
      .returning();

    return updated;
  }

  async delete(companyId: string, id: string) {
    const link = await this.getById(companyId, id);
    await this.db.delete(paymentLinks).where(eq(paymentLinks.id, link.id));
  }

  async incrementUsed(id: string) {
    await this.db
      .update(paymentLinks)
      .set({ usedCount: sql`${paymentLinks.usedCount} + 1` })
      .where(eq(paymentLinks.id, id));
  }

  /** Which payment methods a payment link's store actually has enabled —
   * storefront needs this to decide whether to show a method selector, and
   * whether Paystack/bank transfer are even offered at all. */
  async getEnabledMethods(companyId: string, storeId: string) {
    return this.paymentMethods.getCheckoutMethods(companyId, storeId);
  }

  /** Standalone bank-transfer init for a payment link — no order/invoice
   * involved (payment links have neither), unlike checkout's
   * initBankTransferForCheckout which is coupled to both. Creates one
   * pending `payments` row linked only via meta.paymentLinkId, mirroring
   * how recordPayment links a succeeded Paystack payment. */
  async initBankTransfer(token: string) {
    const link = await this.getByToken(token);

    return this.db.transaction(async (tx) => {
      // Idempotent: reuse an existing pending bank-transfer payment for
      // this link rather than creating a duplicate on repeat visits.
      const [existing] = await tx
        .select()
        .from(payments)
        .where(
          and(
            eq(payments.companyId, link.companyId),
            eq(payments.storeId, link.storeId),
            eq(payments.method, 'bank_transfer' as any),
            eq(payments.status, 'pending' as any),
            sql`${payments.meta} ->> 'paymentLinkId' = ${link.id}` as any,
          ),
        )
        .limit(1)
        .execute();

      let payment = existing ?? null;

      if (!payment) {
        const [created] = await tx
          .insert(payments)
          .values({
            companyId: link.companyId,
            storeId: link.storeId,
            method: 'bank_transfer',
            status: 'pending',
            currency: link.currency,
            amountMinor: link.amountMinor,
            reference: null,
            meta: {
              paymentLinkId: link.id,
              source: 'payment_link',
              createdAt: new Date().toISOString(),
            },
            createdAt: new Date(),
          } as any)
          .returning()
          .execute();

        payment = created;
      }

      // Bank details — the same source checkout reads: bank_accounts, with a
      // store-specific account winning over a company-wide one.
      const [account] = await tx
        .select()
        .from(bankAccounts)
        .where(
          and(
            eq(bankAccounts.companyId, link.companyId),
            eq(bankAccounts.usableForCheckout, true),
            or(
              eq(bankAccounts.storeId, link.storeId),
              isNull(bankAccounts.storeId),
            ),
          ),
        )
        .orderBy(asc(bankAccounts.storeId), asc(bankAccounts.sortOrder))
        .limit(1)
        .execute();

      if (!account) {
        throw new BadRequestException(
          'No bank account is set up for checkout. Add one under Settings → Bank accounts and mark it for checkout.',
        );
      }

      // The account shown is the one the transfer lands in (as checkout).
      if (payment.bankAccountId !== account.id) {
        await tx
          .update(payments)
          .set({ bankAccountId: account.id } as any)
          .where(eq(payments.id, payment.id))
          .execute();
      }

      const bankDetails = {
        bankName: account.bankName,
        accountName: account.accountName,
        accountNumber: account.accountNumber,
        sortCode: account.sortCode,
        instructions: account.instructions,
        requireProof: account.requireProof,
      };

      return {
        payment: {
          id: payment.id,
          status: payment.status,
          method: payment.method,
          currency: payment.currency,
          amountMinor: Number(payment.amountMinor),
        },
        bankDetails,
      };
    });
  }

  async recordPayment(params: {
    linkId: string;
    companyId: string;
    storeId: string;
    provider?: string;
    providerRef: string;
    providerEventId?: string | null;
    amountMinor: number;
    currency: string;
    paidAt?: string | null;
    email?: string | null;
    meta?: any;
  }) {
    await this.db.transaction(async (tx) => {
      // idempotency — skip if already recorded
      const [existing] = await tx
        .select({ id: payments.id })
        .from(payments)
        .where(
          and(
            eq(payments.companyId, params.companyId),
            eq(payments.providerRef, params.providerRef),
          ),
        )
        .limit(1);

      if (existing) return;

      await tx.insert(payments).values({
        companyId: params.companyId,
        storeId: params.storeId,
        method: 'gateway',
        status: 'succeeded',
        provider: params.provider ?? 'paystack',
        providerRef: params.providerRef,
        providerEventId: params.providerEventId ?? null,
        currency: params.currency,
        amountMinor: params.amountMinor,
        receivedAt: params.paidAt ? new Date(params.paidAt) : new Date(),
        confirmedAt: new Date(),
        meta: {
          paymentLinkId: params.linkId,
          email: params.email ?? null,
          ...(params.meta ?? {}),
        },
      });

      await tx
        .update(paymentLinks)
        .set({ usedCount: sql`${paymentLinks.usedCount} + 1` })
        .where(eq(paymentLinks.id, params.linkId));
    });
  }

  /** Admin-manual confirmation for a pending bank-transfer payment created
   * by initBankTransfer — mirrors PaymentService.finalizePendingBankTransferPayment,
   * but standalone: that method requires an invoiceId (allocates against
   * one), which payment-link payments never have. Same idempotent-on-
   * already-succeeded behavior. */
  async finalizeBankTransfer(
    companyId: string,
    userId: string,
    dto: { paymentId: string; reference?: string | null },
  ) {
    return this.db.transaction(async (tx) => {
      const [p] = await tx
        .select()
        .from(payments)
        .where(
          and(
            eq(payments.id, dto.paymentId),
            eq(payments.companyId, companyId),
          ),
        )
        .limit(1)
        .execute();

      if (!p) throw new NotFoundException('Payment not found');

      if (p.status === 'succeeded') {
        return { paymentId: p.id, alreadyConfirmed: true };
      }

      if (p.method !== 'bank_transfer') {
        throw new BadRequestException('Payment is not a bank transfer');
      }
      if (p.status !== 'pending') {
        throw new BadRequestException(
          `Payment must be pending (got ${p.status})`,
        );
      }

      const linkId = (p.meta as any)?.paymentLinkId;
      if (!linkId) {
        throw new BadRequestException(
          'Payment is not linked to a payment link',
        );
      }

      await tx
        .update(payments)
        .set({
          status: 'succeeded',
          reference: dto.reference ?? p.reference ?? null,
          receivedAt: new Date(),
          confirmedAt: new Date(),
          confirmedByUserId: userId,
        } as any)
        .where(eq(payments.id, p.id))
        .execute();

      await tx
        .update(paymentLinks)
        .set({ usedCount: sql`${paymentLinks.usedCount} + 1` })
        .where(eq(paymentLinks.id, linkId));

      return { paymentId: p.id, alreadyConfirmed: false };
    });
  }
}
