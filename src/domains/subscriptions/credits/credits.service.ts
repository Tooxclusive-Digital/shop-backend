import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, desc, eq, sql } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  creditBalance,
  creditTransactions,
} from 'src/infrastructure/drizzle/schema';
import { CacheService } from 'src/infrastructure/cache/cache.service';
import { CreditChannel } from './inputs/credits.types';

type Tx = Parameters<Parameters<db['transaction']>[0]>[0];

@Injectable()
export class CreditService {
  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly cache: CacheService,
  ) {}

  // -----------------------
  // Helpers
  // -----------------------
  private async bumpCompany(companyId: string) {
    await this.cache.bumpCompanyVersion(companyId);
  }

  // -----------------------
  // Usage signal for the admin nav's progressive disclosure — "ever had a
  // transaction" (count > 0), not "currently has balance > 0" (balance can
  // be topped up then spent to zero, which shouldn't re-hide the section).
  // -----------------------
  async countTransactions(companyId: string): Promise<number> {
    const [{ count }] = await this.db
      .select({ count: sql<number>`count(*)` })
      .from(creditTransactions)
      .where(eq(creditTransactions.companyId, companyId));

    return Number(count ?? 0);
  }

  // -----------------------
  // GET balance
  // -----------------------
  async getBalance(companyId: string) {
    return this.cache.getOrSetVersioned(
      companyId,
      ['credits', 'balance', companyId],
      async () => {
        const [row] = await this.db
          .select()
          .from(creditBalance)
          .where(eq(creditBalance.companyId, companyId))
          .execute();

        if (!row) {
          return { balance: 0, lifetimeCredits: 0 };
        }

        return row;
      },
    );
  }

  // -----------------------
  // GET transactions
  // -----------------------
  async getTransactions(
    companyId: string,
    opts?: { channel?: CreditChannel; limit?: number; offset?: number },
  ) {
    const limit = Math.min(Number(opts?.limit ?? 50), 200);
    const offset = Number(opts?.offset ?? 0);

    return this.cache.getOrSetVersioned(
      companyId,
      [
        'credits',
        'transactions',
        companyId,
        opts?.channel ?? 'all',
        String(limit),
        String(offset),
      ],
      async () => {
        const where = and(
          eq(creditTransactions.companyId, companyId),
          opts?.channel
            ? eq(creditTransactions.channel, opts.channel)
            : undefined,
        );

        const rows = await this.db
          .select()
          .from(creditTransactions)
          .where(where)
          .orderBy(desc(creditTransactions.createdAt))
          .limit(limit)
          .offset(offset)
          .execute();

        const [{ count }] = await this.db
          .select({ count: sql<number>`count(*)` })
          .from(creditTransactions)
          .where(where)
          .execute();

        return { rows, count: Number(count ?? 0), limit, offset };
      },
    );
  }

  // -----------------------
  // Top up: a purchase, a plan's credits, or credits support adds
  // -----------------------
  async topUp(
    companyId: string,
    amount: number,
    channel: CreditChannel,
    note?: string,
  ) {
    const result = await this.db.transaction((tx) =>
      this.topUpIn(tx, companyId, amount, channel, note),
    );
    await this.bumpCompany(companyId);
    return result;
  }

  /**
   * topUp inside the caller's transaction, so the credits and whatever
   * paid for them save together or not at all. The caller bumps the
   * company's cache once it commits.
   */
  async topUpIn(
    tx: Tx,
    companyId: string,
    amount: number,
    channel: CreditChannel,
    note?: string,
  ) {
    if (amount <= 0) {
      throw new BadRequestException('Top-up amount must be greater than zero');
    }

    // One statement, so a company's first two top-ups can't both insert.
    const [row] = await tx
      .insert(creditBalance)
      .values({ companyId, balance: amount, lifetimeCredits: amount })
      .onConflictDoUpdate({
        target: creditBalance.companyId,
        set: {
          balance: sql`${creditBalance.balance} + ${amount}`,
          lifetimeCredits: sql`${creditBalance.lifetimeCredits} + ${amount}`,
          updatedAt: new Date(),
        },
      })
      .returning()
      .execute();

    const [transaction] = await tx
      .insert(creditTransactions)
      .values({
        companyId,
        channel,
        type: 'topup',
        amount,
        balanceAfter: row.balance,
        note: note ?? null,
      })
      .returning()
      .execute();

    return {
      balance: row.balance,
      lifetimeCredits: row.lifetimeCredits,
      transaction,
    };
  }

  // -----------------------
  // Debit (called by send service)
  // -----------------------
  async debit(
    companyId: string,
    amount: number,
    channel: CreditChannel,
    referenceType: string,
    referenceId: string | null,
  ) {
    if (amount <= 0) {
      throw new BadRequestException('Debit amount must be greater than zero');
    }

    const result = await this.db.transaction(async (tx) => {
      let [row] = await tx
        .select()
        .from(creditBalance)
        .where(eq(creditBalance.companyId, companyId))
        .for('update')
        .execute();

      // A company with no prior top-up has no row yet — treat that as a
      // zero balance (falls through to the normal insufficient-credits
      // error below) rather than a hard "no balance found" failure, which
      // would otherwise block every never-topped-up company from any
      // credit-metered feature on their very first attempt.
      if (!row) {
        [row] = await tx
          .insert(creditBalance)
          .values({ companyId, balance: 0, lifetimeCredits: 0 })
          .onConflictDoNothing()
          .returning()
          .execute();

        if (!row) {
          [row] = await tx
            .select()
            .from(creditBalance)
            .where(eq(creditBalance.companyId, companyId))
            .for('update')
            .execute();
        }
      }

      if (row.balance < amount) {
        throw new BadRequestException(
          `Insufficient credits. Required: ${amount}, available: ${row.balance}`,
        );
      }

      const newBalance = row.balance - amount;

      await tx
        .update(creditBalance)
        .set({ balance: newBalance, updatedAt: new Date() })
        .where(eq(creditBalance.companyId, companyId))
        .execute();

      const [tx_row] = await tx
        .insert(creditTransactions)
        .values({
          companyId,
          channel,
          type: 'send',
          amount: -amount,
          balanceAfter: newBalance,
          referenceType,
          referenceId,
        })
        .returning()
        .execute();

      return { balance: newBalance, transaction: tx_row };
    });

    await this.bumpCompany(companyId);

    return result;
  }

  // -----------------------
  // Refund (called if send fails after debit)
  // -----------------------
  async refund(
    companyId: string,
    amount: number,
    channel: CreditChannel,
    referenceType: string,
    referenceId: string | null,
    note?: string,
  ) {
    if (amount <= 0) {
      throw new BadRequestException('Refund amount must be greater than zero');
    }

    const result = await this.db.transaction(async (tx) => {
      const [row] = await tx
        .select()
        .from(creditBalance)
        .where(eq(creditBalance.companyId, companyId))
        .for('update')
        .execute();

      if (!row) {
        throw new NotFoundException('No credit balance found for this company');
      }

      const newBalance = row.balance + amount;

      await tx
        .update(creditBalance)
        .set({ balance: newBalance, updatedAt: new Date() })
        .where(eq(creditBalance.companyId, companyId))
        .execute();

      const [tx_row] = await tx
        .insert(creditTransactions)
        .values({
          companyId,
          channel,
          type: 'refund',
          amount,
          balanceAfter: newBalance,
          referenceType,
          referenceId,
          note: note ?? 'Refund due to failed send',
        })
        .returning()
        .execute();

      return { balance: newBalance, transaction: tx_row };
    });

    await this.bumpCompany(companyId);

    return result;
  }

  /**
   * Takes back credits added by mistake, inside the caller's transaction.
   * They come off the lifetime total too: "used" is lifetime less balance,
   * so leaving them there would count them as spent.
   */
  async removeIn(
    tx: Tx,
    companyId: string,
    amount: number,
    channel: CreditChannel,
    note: string,
  ) {
    if (amount <= 0) {
      throw new BadRequestException('Amount must be greater than zero');
    }

    const [row] = await tx
      .select()
      .from(creditBalance)
      .where(eq(creditBalance.companyId, companyId))
      .for('update')
      .execute();

    const available = row?.balance ?? 0;
    if (amount > available) {
      throw new BadRequestException(
        `They only have ${available.toLocaleString('en-NG')} credits left`,
      );
    }

    const balance = available - amount;
    const lifetimeCredits = Math.max(row.lifetimeCredits - amount, balance);

    await tx
      .update(creditBalance)
      .set({ balance, lifetimeCredits, updatedAt: new Date() })
      .where(eq(creditBalance.companyId, companyId))
      .execute();

    const [transaction] = await tx
      .insert(creditTransactions)
      .values({
        companyId,
        channel,
        type: 'adjustment',
        amount: -amount,
        balanceAfter: balance,
        note,
      })
      .returning()
      .execute();

    return { balance, lifetimeCredits, transaction };
  }
}
