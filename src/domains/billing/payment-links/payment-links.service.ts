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

export type CreatePaymentLinkDto = {
  storeId: string;
  title: string;
  description?: string;
  currency: string;
  amountMinor: number;
  maxUses?: number;
  expiresAt?: string;
};

export type UpdatePaymentLinkDto = {
  title?: string;
  description?: string;
  status?: 'active' | 'inactive';
  maxUses?: number;
  expiresAt?: string | null;
};

@Injectable()
export class PaymentLinksService {
  constructor(@Inject(DRIZZLE) private readonly db: DbType) {}

  async create(companyId: string, userId: string, dto: CreatePaymentLinkDto) {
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
    return this.db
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
  }

  async getById(companyId: string, id: string) {
    const [link] = await this.db
      .select()
      .from(paymentLinks)
      .where(
        and(eq(paymentLinks.id, id), eq(paymentLinks.companyId, companyId)),
      );

    if (!link) throw new NotFoundException('Payment link not found');
    return link;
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

  async update(companyId: string, id: string, dto: UpdatePaymentLinkDto) {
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
