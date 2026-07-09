import { Inject, Injectable } from '@nestjs/common';
import { and, count, eq, isNull, ne, sql } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  discountCodes,
  discountCodeRedemptions,
  orders,
} from 'src/infrastructure/drizzle/schema';

type TxOrDb = db | any;

export type DiscountValidationContext = {
  cartId: string;
  subtotal: number;
  customerId?: string | null;
  guestToken?: string | null;
};

export type DiscountValidationResult =
  | {
      valid: true;
      discountCodeId: string;
      discountAmount: number;
      type: 'percentage' | 'fixed' | 'free_shipping';
    }
  | { valid: false; reason: string };

@Injectable()
export class DiscountValidationService {
  constructor(@Inject(DRIZZLE) private readonly db: db) {}

  /**
   * Validates a code against all rules and computes the discount amount.
   * Does NOT reserve/persist a redemption — call reserveRedemption() after
   * this returns valid:true, inside the same request.
   */
  async validate(
    companyId: string,
    storeId: string,
    rawCode: string,
    ctx: DiscountValidationContext,
  ): Promise<DiscountValidationResult> {
    const code = rawCode.trim().toUpperCase();

    const [discount] = await this.db
      .select()
      .from(discountCodes)
      .where(
        and(
          eq(discountCodes.companyId, companyId),
          eq(discountCodes.storeId, storeId),
          eq(discountCodes.code, code),
          isNull(discountCodes.deletedAt),
        ),
      )
      .execute();

    if (!discount) return { valid: false, reason: 'Invalid discount code' };

    return this.validateDiscountRow(companyId, storeId, discount, ctx);
  }

  /**
   * Re-runs all validation rules for an already-applied code, looked up by
   * id rather than code string. Used on every cart totals recalculation to
   * catch codes that expired / hit their limit mid-session.
   */
  async revalidateById(
    companyId: string,
    storeId: string,
    discountCodeId: string,
    ctx: DiscountValidationContext,
  ): Promise<DiscountValidationResult> {
    const [discount] = await this.db
      .select()
      .from(discountCodes)
      .where(
        and(
          eq(discountCodes.companyId, companyId),
          eq(discountCodes.storeId, storeId),
          eq(discountCodes.id, discountCodeId),
          isNull(discountCodes.deletedAt),
        ),
      )
      .execute();

    if (!discount) return { valid: false, reason: 'Invalid discount code' };

    return this.validateDiscountRow(companyId, storeId, discount, ctx);
  }

  private async validateDiscountRow(
    companyId: string,
    storeId: string,
    discount: typeof discountCodes.$inferSelect,
    ctx: DiscountValidationContext,
  ): Promise<DiscountValidationResult> {
    if (!discount.isActive)
      return { valid: false, reason: 'This discount code is no longer active' };

    const now = new Date();
    if (discount.startsAt && now < discount.startsAt) {
      return { valid: false, reason: 'This discount code is not active yet' };
    }
    if (discount.endsAt && now > discount.endsAt) {
      return { valid: false, reason: 'This discount code has expired' };
    }

    const minPurchase = discount.minimumPurchaseAmount
      ? Number(discount.minimumPurchaseAmount)
      : 0;
    if (ctx.subtotal < minPurchase) {
      return {
        valid: false,
        reason: `Minimum purchase of ${minPurchase} required for this code`,
      };
    }

    if (
      discount.usageLimitTotal != null &&
      discount.timesRedeemed >= discount.usageLimitTotal
    ) {
      return {
        valid: false,
        reason: 'This discount code has reached its usage limit',
      };
    }

    const identityFilter = ctx.customerId
      ? eq(discountCodeRedemptions.customerId, ctx.customerId)
      : ctx.guestToken
        ? eq(discountCodeRedemptions.guestToken, ctx.guestToken)
        : null;

    if (identityFilter) {
      const [{ value: usedCount }] = await this.db
        .select({ value: count() })
        .from(discountCodeRedemptions)
        .where(
          and(
            eq(discountCodeRedemptions.discountCodeId, discount.id),
            identityFilter,
            ne(discountCodeRedemptions.status, 'released'),
            ne(discountCodeRedemptions.cartId, ctx.cartId),
          ),
        )
        .execute();

      if (Number(usedCount) >= discount.usageLimitPerCustomer) {
        return {
          valid: false,
          reason: 'You have already used this discount code',
        };
      }
    }

    if (discount.eligibility === 'first_time_customer') {
      const identity = ctx.customerId
        ? eq(orders.customerId, ctx.customerId)
        : null;

      if (identity) {
        const [{ value: priorOrders }] = await this.db
          .select({ value: count() })
          .from(orders)
          .where(
            and(
              eq(orders.companyId, companyId),
              eq(orders.storeId, storeId),
              identity,
              ne(orders.status, 'cancelled'),
            ),
          )
          .execute();

        if (Number(priorOrders) > 0) {
          return {
            valid: false,
            reason: 'This code is only valid for first-time customers',
          };
        }
      }
    }

    const discountAmount = this.computeDiscountAmount(discount, ctx.subtotal);

    return {
      valid: true,
      discountCodeId: discount.id,
      discountAmount,
      type: discount.type as 'percentage' | 'fixed' | 'free_shipping',
    };
  }

  private computeDiscountAmount(
    discount: typeof discountCodes.$inferSelect,
    subtotal: number,
  ): number {
    if (discount.type === 'free_shipping') return 0; // handled separately in shipping calc

    if (discount.type === 'percentage') {
      const pct = Number(discount.value ?? 0);
      let amount = (subtotal * pct) / 100;
      if (discount.maxDiscountAmount != null) {
        amount = Math.min(amount, Number(discount.maxDiscountAmount));
      }
      return Math.min(amount, subtotal);
    }

    // fixed
    const fixed = Number(discount.value ?? 0);
    return Math.min(fixed, subtotal);
  }

  /**
   * Reserves a redemption slot transactionally (row-locks the discount code
   * row to prevent a race between two concurrent carts using the last slot).
   * Call immediately after validate() returns valid:true.
   */
  async reserveRedemption(
    companyId: string,
    storeId: string,
    discountCodeId: string,
    ctx: {
      cartId: string;
      customerId?: string | null;
      guestToken?: string | null;
      discountAmount: number;
    },
  ) {
    return this.db.transaction(async (tx: TxOrDb) => {
      const [locked] = await tx
        .select()
        .from(discountCodes)
        .where(eq(discountCodes.id, discountCodeId))
        .for('update')
        .execute();

      if (!locked) throw new Error('Discount code not found');

      if (
        locked.usageLimitTotal != null &&
        locked.timesRedeemed >= locked.usageLimitTotal
      ) {
        throw new Error('This discount code has reached its usage limit');
      }

      // Clear any existing reservation for this cart (re-applying / swapping codes)
      await tx
        .delete(discountCodeRedemptions)
        .where(eq(discountCodeRedemptions.cartId, ctx.cartId))
        .execute();

      await tx
        .insert(discountCodeRedemptions)
        .values({
          companyId,
          storeId,
          discountCodeId,
          cartId: ctx.cartId,
          customerId: ctx.customerId ?? null,
          guestToken: ctx.guestToken ?? null,
          discountAmount: String(ctx.discountAmount),
          status: 'reserved',
        })
        .execute();

      await tx
        .update(discountCodes)
        .set({ timesRedeemed: locked.timesRedeemed + 1 })
        .where(eq(discountCodes.id, discountCodeId))
        .execute();
    });
  }

  /**
   * Releases a reserved redemption (cart cleared code, or cart abandoned)
   * and decrements the usage counter so the slot becomes available again.
   */
  async releaseRedemption(cartId: string) {
    return this.db.transaction(async (tx: TxOrDb) => {
      const [redemption] = await tx
        .select()
        .from(discountCodeRedemptions)
        .where(
          and(
            eq(discountCodeRedemptions.cartId, cartId),
            ne(discountCodeRedemptions.status, 'released'),
          ),
        )
        .execute();

      if (!redemption) return;

      await tx
        .update(discountCodeRedemptions)
        .set({ status: 'released' })
        .where(eq(discountCodeRedemptions.id, redemption.id))
        .execute();

      await tx
        .update(discountCodes)
        .set({
          timesRedeemed: sql`GREATEST(${discountCodes.timesRedeemed} - 1, 0)`,
        })
        .where(eq(discountCodes.id, redemption.discountCodeId))
        .execute();
    });
  }

  /**
   * Confirms a reservation once the order is actually created (checkout completed).
   */
  async confirmRedemption(
    cartId: string,
    orderId: string,
    checkoutId?: string | null,
  ) {
    await this.db
      .update(discountCodeRedemptions)
      .set({ status: 'confirmed', orderId, checkoutId: checkoutId ?? null })
      .where(
        and(
          eq(discountCodeRedemptions.cartId, cartId),
          ne(discountCodeRedemptions.status, 'released'),
        ),
      )
      .execute();
  }
}
