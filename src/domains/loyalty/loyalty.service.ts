import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { and, desc, eq, sql } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  loyaltySettings,
  loyaltyLedger,
  loyaltyBalances,
  customers,
  orderEvents,
  orders,
} from 'src/infrastructure/drizzle/schema';
import { CacheService } from 'src/infrastructure/cache/cache.service';
import { assertPointsUsable } from 'src/domains/commerce/orders/order-status-rules';
import { formatAmount } from 'src/domains/notification/email/templates/format';
import { UpsertLoyaltySettingsInput } from './input/upsert-loyalty-settings.type';

// ── Pure calculation helpers (no DB, O(1)) ────────────────────────────────

export function calcPointsToEarn(
  earnRate: number,
  earnAmount: number,
  orderAmountMajor: number,
): number {
  if (earnAmount <= 0) return 0;
  return Math.floor((orderAmountMajor / earnAmount) * earnRate);
}

export function calcRedemptionValueMinor(
  pointValueMinor: number,
  points: number,
): number {
  return points * pointValueMinor;
}

/** Under "Loyalty points used" in the order's history: "650 points, ₦6,500 off". */
export function pointsUsedMessage(
  points: number,
  discountMinor: number,
  currency: string | null,
): string {
  const off = formatAmount(discountMinor / 100, currency).replace(/\.00$/, '');
  return `${points.toLocaleString('en-NG')} ${points === 1 ? 'point' : 'points'}, ${off} off`;
}

/** Who used a customer's points. */
export type PointsUsedBy = { userId?: string | null; ip?: string | null };

// ─────────────────────────────────────────────────────────────────────────────

@Injectable()
export class LoyaltyService {
  private readonly logger = new Logger(LoyaltyService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly cache: CacheService,
  ) {}

  // ── Settings ──────────────────────────────────────────────────────────────

  async getSettings(companyId: string) {
    return this.cache.getOrSetVersioned(
      companyId,
      ['loyalty', 'settings'],
      async () => {
        const [row] = await this.db
          .select()
          .from(loyaltySettings)
          .where(eq(loyaltySettings.companyId, companyId))
          .limit(1);
        return row ?? null;
      },
      { ttlSeconds: 300 },
    );
  }

  async upsertSettings(companyId: string, dto: UpsertLoyaltySettingsInput) {
    const [existing] = await this.db
      .select({ id: loyaltySettings.id })
      .from(loyaltySettings)
      .where(eq(loyaltySettings.companyId, companyId))
      .limit(1);

    let result;
    if (existing) {
      [result] = await this.db
        .update(loyaltySettings)
        .set({ ...dto, updatedAt: new Date() })
        .where(eq(loyaltySettings.companyId, companyId))
        .returning();
    } else {
      [result] = await this.db
        .insert(loyaltySettings)
        .values({ companyId, ...dto })
        .returning();
    }

    await this.cache.bumpCompanyVersion(companyId);
    return result;
  }

  // ── Balance — O(1) from materialised table ────────────────────────────────

  async getBalance(companyId: string, customerId: string) {
    return this.cache.getOrSetVersioned(
      companyId,
      ['loyalty', 'balance', customerId],
      async () => {
        const [row] = await this.db
          .select({
            points: loyaltyBalances.points,
            lifetimeEarned: loyaltyBalances.lifetimeEarned,
          })
          .from(loyaltyBalances)
          .where(
            and(
              eq(loyaltyBalances.companyId, companyId),
              eq(loyaltyBalances.customerId, customerId),
            ),
          )
          .limit(1);

        const settings = await this.getSettings(companyId);
        const points = row?.points ?? 0;
        const valueMinor = calcRedemptionValueMinor(
          settings?.pointValueMinor ?? 1000,
          points,
        );

        return {
          points,
          lifetimeEarned: row?.lifetimeEarned ?? 0,
          valueMinor,
          valueMajor: valueMinor / 100,
        };
      },
      { ttlSeconds: 60 },
    );
  }

  // ── Ledger history — paginated ────────────────────────────────────────────

  async getLedger(
    companyId: string,
    customerId: string,
    opts: { limit?: number; offset?: number } = {},
  ) {
    const limit = Math.min(Number(opts.limit ?? 20), 100);
    const offset = Number(opts.offset ?? 0);

    return this.cache.getOrSetVersioned(
      companyId,
      ['loyalty', 'ledger', customerId, String(limit), String(offset)],
      () =>
        this.db
          .select()
          .from(loyaltyLedger)
          .where(
            and(
              eq(loyaltyLedger.companyId, companyId),
              eq(loyaltyLedger.customerId, customerId),
            ),
          )
          .orderBy(desc(loyaltyLedger.createdAt))
          .limit(limit)
          .offset(offset),
      { ttlSeconds: 60 },
    );
  }

  // ── Credit points for a completed order ───────────────────────────────────

  async creditForOrder(
    companyId: string,
    customerId: string | null | undefined,
    orderId: string,
    orderAmountMajor: number,
  ): Promise<void> {
    if (!customerId) return; // guest order — no loyalty

    const settings = await this.getSettings(companyId);
    if (!settings?.enabled) return;

    const points = calcPointsToEarn(
      settings.earnRate,
      settings.earnAmount,
      orderAmountMajor,
    );
    if (points <= 0) return;

    try {
      await this.db.transaction(async (tx) => {
        // One credit per order at a time: the payment paths and the
        // payment.succeeded listener (LoyaltyEarnListener) can both get here
        // for the same order, and the check below alone lets two at once
        // both see "not credited yet".
        await tx.execute(
          sql`SELECT pg_advisory_xact_lock(hashtext(${`loyalty-earn:${orderId}`}))`,
        );

        // Idempotency: skip if we already credited this order
        const [existing] = await tx
          .select({ id: loyaltyLedger.id })
          .from(loyaltyLedger)
          .where(
            and(
              eq(loyaltyLedger.companyId, companyId),
              eq(loyaltyLedger.customerId, customerId),
              eq(loyaltyLedger.referenceId, orderId),
              eq(loyaltyLedger.type, 'earn'),
            ),
          )
          .limit(1);

        if (existing) return;

        await tx.insert(loyaltyLedger).values({
          companyId,
          customerId,
          points,
          type: 'earn',
          referenceId: orderId,
          referenceType: 'order',
          note: `Earned from order`,
        });

        await tx
          .insert(loyaltyBalances)
          .values({
            companyId,
            customerId,
            points,
            lifetimeEarned: points,
          })
          .onConflictDoUpdate({
            target: [loyaltyBalances.companyId, loyaltyBalances.customerId],
            set: {
              points: sql`${loyaltyBalances.points} + ${points}`,
              lifetimeEarned: sql`${loyaltyBalances.lifetimeEarned} + ${points}`,
              updatedAt: new Date(),
            },
          });
      });

      await this.cache.bumpCompanyVersion(companyId);
      this.logger.log(
        `[Loyalty] +${points} pts → customer ${customerId} (order ${orderId})`,
      );
    } catch (err: any) {
      // Non-fatal — log and continue so the order flow is never blocked
      this.logger.error(
        `[Loyalty] creditForOrder failed for ${orderId}: ${err?.message}`,
      );
    }
  }

  // ── Redeem points against an order ────────────────────────────────────────

  /**
   * Takes points off an unpaid order. Called through
   * OrderEditsService.editWithinPaid with its transaction, which brings the
   * invoice down to match: on its own this only changes the order, and the
   * customer would still be billed the full amount.
   */
  async redeemPoints(
    companyId: string,
    customerId: string,
    orderId: string,
    pointsToRedeem: number,
    by: PointsUsedBy = {},
    ctx?: { tx?: db },
  ): Promise<{ pointsRedeemed: number; discountMinor: number }> {
    const reader = ctx?.tx ?? this.db;
    const settings = await this.getSettings(companyId);
    if (!settings?.enabled) {
      throw new BadRequestException('Loyalty programme is not enabled');
    }
    if (pointsToRedeem < (settings.minRedemptionPoints ?? 0)) {
      throw new BadRequestException(
        `Minimum redemption is ${settings.minRedemptionPoints} points`,
      );
    }

    const [customer] = await reader
      .select({ id: customers.id })
      .from(customers)
      .where(
        and(eq(customers.id, customerId), eq(customers.companyId, companyId)),
      )
      .limit(1);
    if (!customer) throw new NotFoundException('Customer not found');

    const [order] = await reader
      .select({
        id: orders.id,
        status: orders.status,
        subtotal: orders.subtotal,
        discountTotal: orders.discountTotal,
        taxTotal: orders.taxTotal,
        shippingTotal: orders.shippingTotal,
        currency: orders.currency,
      })
      .from(orders)
      .where(and(eq(orders.id, orderId), eq(orders.companyId, companyId)))
      .limit(1);
    if (!order) throw new NotFoundException('Order not found');
    assertPointsUsable(order.status);

    const discountMinor = calcRedemptionValueMinor(
      settings.pointValueMinor,
      pointsToRedeem,
    );

    const run = async (tx: db) => {
      const [balRow] = await tx
        .select({ points: loyaltyBalances.points })
        .from(loyaltyBalances)
        .where(
          and(
            eq(loyaltyBalances.companyId, companyId),
            eq(loyaltyBalances.customerId, customerId),
          ),
        )
        .for('update')
        .limit(1);

      const currentPoints = balRow?.points ?? 0;
      if (currentPoints < pointsToRedeem) {
        throw new BadRequestException(
          `Insufficient points. Available: ${currentPoints}`,
        );
      }

      await tx.insert(loyaltyLedger).values({
        companyId,
        customerId,
        points: -pointsToRedeem,
        type: 'redeem',
        referenceId: orderId,
        referenceType: 'order',
        note: `Redeemed against order`,
      });

      await tx
        .update(loyaltyBalances)
        .set({
          points: sql`${loyaltyBalances.points} - ${pointsToRedeem}`,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(loyaltyBalances.companyId, companyId),
            eq(loyaltyBalances.customerId, customerId),
          ),
        );

      // Apply the loyalty discount to the order atomically.
      // Use major-unit string fields (guaranteed notNull) — minor columns
      // may be zero/null on older or certain order types.
      const subtotalMajor = Number(order.subtotal ?? 0);
      const taxMajor = Number(order.taxTotal ?? 0);
      const shippingMajor = Number(order.shippingTotal ?? 0);
      const existingDiscountMajor = Number(order.discountTotal ?? 0);

      const addedMajor = discountMinor / 100;
      const newDiscountMajor = existingDiscountMajor + addedMajor;
      const newTotalMajor = Math.max(
        0,
        subtotalMajor + taxMajor + shippingMajor - newDiscountMajor,
      );
      const newDiscountMinor = Math.round(newDiscountMajor * 100);
      const newTotalMinor = Math.round(newTotalMajor * 100);

      await tx
        .update(orders)
        .set({
          discountTotal: String(newDiscountMajor),
          discountTotalMinor: newDiscountMinor,
          total: String(newTotalMajor),
          totalMinor: newTotalMinor,
        })
        .where(eq(orders.id, orderId));

      await tx.insert(orderEvents).values({
        companyId,
        orderId,
        type: 'loyalty_points_used',
        actorUserId: by.userId ?? null,
        ipAddress: by.ip ?? null,
        message: pointsUsedMessage(
          pointsToRedeem,
          discountMinor,
          order.currency,
        ),
      });
    };

    if (ctx?.tx) {
      await run(ctx.tx);
    } else {
      await this.db.transaction(run);
      await this.cache.bumpCompanyVersion(companyId);
    }

    this.logger.log(
      `[Loyalty] -${pointsToRedeem} pts → customer ${customerId} (order ${orderId}, discount ₦${discountMinor / 100})`,
    );

    return { pointsRedeemed: pointsToRedeem, discountMinor };
  }

  // ── POS redemption (two-phase) ────────────────────────────────────────────
  // POS applies the loyalty discount as part of the order's own discount
  // step so the invoice/payment totals are right from the start — so these
  // two methods deliberately do NOT touch order totals (unlike
  // redeemPoints, which patches an existing order).

  /** Validate a redemption and return its value without burning points. */
  async quoteRedemption(
    companyId: string,
    customerId: string,
    pointsToRedeem: number,
  ): Promise<{ discountMinor: number }> {
    const settings = await this.getSettings(companyId);
    if (!settings?.enabled) {
      throw new BadRequestException('Loyalty programme is not enabled');
    }
    if (pointsToRedeem < (settings.minRedemptionPoints ?? 0)) {
      throw new BadRequestException(
        `Minimum redemption is ${settings.minRedemptionPoints} points`,
      );
    }

    const balance = await this.getBalance(companyId, customerId);
    if ((balance?.points ?? 0) < pointsToRedeem) {
      throw new BadRequestException(
        `Insufficient points. Available: ${balance?.points ?? 0}`,
      );
    }

    return {
      discountMinor: calcRedemptionValueMinor(
        settings.pointValueMinor,
        pointsToRedeem,
      ),
    };
  }

  /** Burn points against an order: ledger, balance and the order's history. */
  async burnPointsForOrder(
    companyId: string,
    customerId: string,
    orderId: string,
    pointsToRedeem: number,
    sale: { discountMinor: number; currency: string; by?: PointsUsedBy },
  ): Promise<void> {
    await this.db.transaction(async (tx) => {
      const [balRow] = await tx
        .select({ points: loyaltyBalances.points })
        .from(loyaltyBalances)
        .where(
          and(
            eq(loyaltyBalances.companyId, companyId),
            eq(loyaltyBalances.customerId, customerId),
          ),
        )
        .for('update')
        .limit(1);

      const currentPoints = balRow?.points ?? 0;
      if (currentPoints < pointsToRedeem) {
        throw new BadRequestException(
          `Insufficient points. Available: ${currentPoints}`,
        );
      }

      await tx.insert(loyaltyLedger).values({
        companyId,
        customerId,
        points: -pointsToRedeem,
        type: 'redeem',
        referenceId: orderId,
        referenceType: 'order',
        note: `Redeemed at POS`,
      });

      await tx
        .update(loyaltyBalances)
        .set({
          points: sql`${loyaltyBalances.points} - ${pointsToRedeem}`,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(loyaltyBalances.companyId, companyId),
            eq(loyaltyBalances.customerId, customerId),
          ),
        );

      await tx.insert(orderEvents).values({
        companyId,
        orderId,
        type: 'loyalty_points_used',
        actorUserId: sale.by?.userId ?? null,
        ipAddress: sale.by?.ip ?? null,
        message: pointsUsedMessage(
          pointsToRedeem,
          sale.discountMinor,
          sale.currency,
        ),
      });
    });

    await this.cache.bumpCompanyVersion(companyId);
  }

  // ── Manual adjustment ─────────────────────────────────────────────────────

  async adjustPoints(
    companyId: string,
    customerId: string,
    delta: number,
    note: string,
  ): Promise<void> {
    if (delta === 0) throw new BadRequestException('Delta cannot be zero');

    const [customer] = await this.db
      .select({ id: customers.id })
      .from(customers)
      .where(
        and(eq(customers.id, customerId), eq(customers.companyId, companyId)),
      )
      .limit(1);
    if (!customer) throw new NotFoundException('Customer not found');

    await this.db.transaction(async (tx) => {
      if (delta < 0) {
        const [balRow] = await tx
          .select({ points: loyaltyBalances.points })
          .from(loyaltyBalances)
          .where(
            and(
              eq(loyaltyBalances.companyId, companyId),
              eq(loyaltyBalances.customerId, customerId),
            ),
          )
          .for('update')
          .limit(1);

        const current = balRow?.points ?? 0;
        if (current + delta < 0) {
          throw new BadRequestException(
            `Cannot reduce below zero. Current balance: ${current}`,
          );
        }
      }

      await tx.insert(loyaltyLedger).values({
        companyId,
        customerId,
        points: delta,
        type: 'adjust',
        referenceType: 'manual',
        note,
      });

      await tx
        .insert(loyaltyBalances)
        .values({
          companyId,
          customerId,
          points: delta,
          lifetimeEarned: delta > 0 ? delta : 0,
        })
        .onConflictDoUpdate({
          target: [loyaltyBalances.companyId, loyaltyBalances.customerId],
          set: {
            points: sql`${loyaltyBalances.points} + ${delta}`,
            lifetimeEarned:
              delta > 0
                ? sql`${loyaltyBalances.lifetimeEarned} + ${delta}`
                : loyaltyBalances.lifetimeEarned,
            updatedAt: new Date(),
          },
        });
    });

    await this.cache.bumpCompanyVersion(companyId);
  }

  // ── Usage signal for admin nav progressive disclosure ─────────────────────
  // Settings.enabled means "configured", not "used" — this counts actual
  // ledger activity (points ever earned/redeemed/adjusted) so Loyalty stays
  // hidden in the sidebar until the merchant has real usage, not just a
  // toggle flipped on.

  async countLedgerActivity(companyId: string): Promise<number> {
    const [{ count }] = await this.db
      .select({ count: sql<number>`count(*)` })
      .from(loyaltyLedger)
      .where(eq(loyaltyLedger.companyId, companyId));

    return Number(count ?? 0);
  }

  // ── Top customers by points (leaderboard) ─────────────────────────────────

  async getTopCustomers(companyId: string, limit = 10) {
    return this.cache.getOrSetVersioned(
      companyId,
      ['loyalty', 'top', String(limit)],
      () =>
        this.db
          .select({
            customerId: loyaltyBalances.customerId,
            points: loyaltyBalances.points,
            lifetimeEarned: loyaltyBalances.lifetimeEarned,
            firstName: customers.firstName,
            lastName: customers.lastName,
            email: customers.billingEmail,
          })
          .from(loyaltyBalances)
          .innerJoin(customers, eq(customers.id, loyaltyBalances.customerId))
          .where(eq(loyaltyBalances.companyId, companyId))
          .orderBy(desc(loyaltyBalances.points))
          .limit(Math.min(limit, 50)),
      { ttlSeconds: 120 },
    );
  }
}
