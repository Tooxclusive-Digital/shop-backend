import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  discountCodes,
  discountCodeRedemptions,
} from 'src/infrastructure/drizzle/schema';
import {
  CreateDiscountCodeInput,
  UpdateDiscountCodeInput,
} from '../input/discount-code.type';

@Injectable()
export class DiscountCodesService {
  constructor(@Inject(DRIZZLE) private readonly db: db) {}

  private normalizeCode(code: string) {
    return code.trim().toUpperCase();
  }

  async create(
    companyId: string,
    storeId: string,
    input: CreateDiscountCodeInput,
  ) {
    const code = this.normalizeCode(input.code);

    if (input.type !== 'free_shipping' && input.value == null) {
      throw new BadRequestException(
        'value is required for percentage and fixed discount codes',
      );
    }

    const [existing] = await this.db
      .select({ id: discountCodes.id })
      .from(discountCodes)
      .where(
        and(
          eq(discountCodes.storeId, storeId),
          eq(discountCodes.code, code),
          isNull(discountCodes.deletedAt),
        ),
      )
      .execute();

    if (existing) {
      throw new BadRequestException(
        `A discount code "${code}" already exists for this store`,
      );
    }

    const [created] = await this.db
      .insert(discountCodes)
      .values({
        companyId,
        storeId,
        code,
        description: input.description ?? null,
        type: input.type,
        value: input.value != null ? String(input.value) : null,
        currency: input.currency ?? 'NGN',
        minimumPurchaseAmount:
          input.minimumPurchaseAmount != null
            ? String(input.minimumPurchaseAmount)
            : null,
        maxDiscountAmount:
          input.maxDiscountAmount != null
            ? String(input.maxDiscountAmount)
            : null,
        usageLimitTotal: input.usageLimitTotal ?? null,
        usageLimitPerCustomer: input.usageLimitPerCustomer ?? 1,
        eligibility: input.eligibility ?? 'all',
        startsAt: input.startsAt ? new Date(input.startsAt) : null,
        endsAt: input.endsAt ? new Date(input.endsAt) : null,
        isActive: input.isActive ?? true,
      })
      .returning()
      .execute();

    return created;
  }

  // Usage signal for the admin nav's progressive disclosure — "has this
  // merchant ever created a discount code" anywhere across the company, not
  // a full listing and not scoped to one store (unlike `list`, which is
  // store-scoped for the actual discounts UI) — just a cheap count.
  async count(companyId: string): Promise<number> {
    const [{ count }] = await this.db
      .select({ count: sql<number>`count(*)` })
      .from(discountCodes)
      .where(
        and(
          eq(discountCodes.companyId, companyId),
          isNull(discountCodes.deletedAt),
        ),
      );

    return Number(count ?? 0);
  }

  async list(
    companyId: string,
    storeId: string,
    q?: { status?: 'active' | 'inactive'; search?: string },
  ) {
    const where = and(
      eq(discountCodes.companyId, companyId),
      eq(discountCodes.storeId, storeId),
      isNull(discountCodes.deletedAt),
      q?.status === 'active' ? eq(discountCodes.isActive, true) : undefined,
      q?.status === 'inactive' ? eq(discountCodes.isActive, false) : undefined,
    );

    return this.db
      .select()
      .from(discountCodes)
      .where(where)
      .orderBy(desc(discountCodes.createdAt))
      .execute();
  }

  async getByIdOrThrow(companyId: string, storeId: string, id: string) {
    const [row] = await this.db
      .select()
      .from(discountCodes)
      .where(
        and(
          eq(discountCodes.companyId, companyId),
          eq(discountCodes.storeId, storeId),
          eq(discountCodes.id, id),
          isNull(discountCodes.deletedAt),
        ),
      )
      .execute();

    if (!row) throw new BadRequestException('Discount code not found');
    return row;
  }

  async update(
    companyId: string,
    storeId: string,
    id: string,
    input: UpdateDiscountCodeInput,
  ) {
    await this.getByIdOrThrow(companyId, storeId, id);

    const [updated] = await this.db
      .update(discountCodes)
      .set({
        ...(input.code != null && { code: this.normalizeCode(input.code) }),
        ...(input.description !== undefined && {
          description: input.description,
        }),
        ...(input.type != null && { type: input.type }),
        ...(input.value !== undefined && {
          value: input.value != null ? String(input.value) : null,
        }),
        ...(input.currency != null && { currency: input.currency }),
        ...(input.minimumPurchaseAmount !== undefined && {
          minimumPurchaseAmount:
            input.minimumPurchaseAmount != null
              ? String(input.minimumPurchaseAmount)
              : null,
        }),
        ...(input.maxDiscountAmount !== undefined && {
          maxDiscountAmount:
            input.maxDiscountAmount != null
              ? String(input.maxDiscountAmount)
              : null,
        }),
        ...(input.usageLimitTotal !== undefined && {
          usageLimitTotal: input.usageLimitTotal,
        }),
        ...(input.usageLimitPerCustomer != null && {
          usageLimitPerCustomer: input.usageLimitPerCustomer,
        }),
        ...(input.eligibility != null && { eligibility: input.eligibility }),
        ...(input.startsAt !== undefined && {
          startsAt: input.startsAt ? new Date(input.startsAt) : null,
        }),
        ...(input.endsAt !== undefined && {
          endsAt: input.endsAt ? new Date(input.endsAt) : null,
        }),
        ...(input.isActive != null && { isActive: input.isActive }),
        updatedAt: new Date(),
      })
      .where(
        and(eq(discountCodes.companyId, companyId), eq(discountCodes.id, id)),
      )
      .returning()
      .execute();

    return updated;
  }

  async delete(companyId: string, storeId: string, id: string) {
    await this.getByIdOrThrow(companyId, storeId, id);

    await this.db
      .update(discountCodes)
      .set({ deletedAt: new Date(), isActive: false })
      .where(
        and(eq(discountCodes.companyId, companyId), eq(discountCodes.id, id)),
      )
      .execute();

    return { success: true };
  }

  async listRedemptions(companyId: string, storeId: string, id: string) {
    await this.getByIdOrThrow(companyId, storeId, id);

    return this.db
      .select()
      .from(discountCodeRedemptions)
      .where(
        and(
          eq(discountCodeRedemptions.companyId, companyId),
          eq(discountCodeRedemptions.discountCodeId, id),
        ),
      )
      .orderBy(desc(discountCodeRedemptions.redeemedAt))
      .execute();
  }
}
