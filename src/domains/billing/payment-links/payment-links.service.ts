import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, eq, desc, sql } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db as DbType } from 'src/infrastructure/drizzle/types/drizzle';
import { paymentLinks, payments } from 'src/infrastructure/drizzle/schema';
import { nanoid } from 'nanoid';
import { CreatePaymentLinkInput } from './input/create-payment-link.type';
import { UpdatePaymentLinkInput } from './input/update-payment-link.type';
import { StoresService } from 'src/domains/commerce/stores/stores.service';

@Injectable()
export class PaymentLinksService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DbType,
    private readonly stores: StoresService,
  ) {}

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

    const [link] = await this.db
      .insert(paymentLinks)
      .values({
        companyId,
        storeId: dto.storeId,
        token,
        title: dto.title,
        description: dto.description,
        currency: dto.currency,
        amountMinor: dto.amountMinor,
        maxUses: dto.maxUses ?? null,
        expiresAt: dto.expiresAt ? new Date(dto.expiresAt) : null,
        createdByUserId: userId,
      })
      .returning();

    return link;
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

  async recordPayment(params: {
    linkId: string;
    companyId: string;
    storeId: string;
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
        provider: 'paystack',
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
}
