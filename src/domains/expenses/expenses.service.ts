import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, desc, eq, gte, isNull, lte, or, sql } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  expenseCategories,
  expenses,
  suppliers,
} from 'src/infrastructure/drizzle/schema';
import { CacheService } from 'src/infrastructure/cache/cache.service';
import { AuditLogService } from 'src/infrastructure/audit/audit-log.service';
import { AwsService } from 'src/infrastructure/aws/aws.service';
import { User } from 'src/domains/iam/types/user.type';
import {
  CreateExpenseInput,
  ExpenseQueryInput,
  UpdateExpenseInput,
} from './inputs';

@Injectable()
export class ExpensesService {
  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly cache: CacheService,
    private readonly auditService: AuditLogService,
    private readonly aws: AwsService,
  ) {}

  private tags(companyId: string) {
    return [`company:${companyId}:expenses`];
  }

  /**
   * A receipt reaches the client as a short-lived signed URL, never as a
   * stored link. The key is what lives in the row; anything else would
   * make a merchant's financial records readable by URL alone.
   */
  private async withReceiptUrl<T extends { receiptKey: string | null }>(
    row: T,
  ): Promise<T & { receiptUrl: string | null }> {
    if (!row.receiptKey) return { ...row, receiptUrl: null };
    try {
      return {
        ...row,
        receiptUrl: await this.aws.getSignedUrl(row.receiptKey, 300),
      };
    } catch {
      // A missing or unreadable object should not take the whole list
      // down — the expense is still a valid record without its receipt.
      return { ...row, receiptUrl: null };
    }
  }

  /**
   * A prepaid span has to be a real one.
   *
   * Both dates or neither: half a span cannot be apportioned, and
   * silently ignoring the half that was set would spread nothing while
   * the merchant believed it was spread.
   */
  private assertCoverageValid(from?: string | null, to?: string | null) {
    const hasFrom = !!from;
    const hasTo = !!to;

    if (hasFrom !== hasTo) {
      throw new BadRequestException(
        'A period needs both a start and an end date',
      );
    }
    if (hasFrom && hasTo && to! < from!) {
      throw new BadRequestException('The period ends before it starts');
    }
  }

  async list(companyId: string, query: ExpenseQueryInput = {}) {
    const { from, to, categoryId, supplierId, storeId } = query;
    const limit = Math.min(query.limit ?? 50, 200);
    const offset = query.offset ?? 0;

    const clauses = [eq(expenses.companyId, companyId)];
    if (from) clauses.push(gte(expenses.spentAt, from));
    if (to) clauses.push(lte(expenses.spentAt, to));
    if (categoryId) clauses.push(eq(expenses.categoryId, categoryId));
    if (supplierId) clauses.push(eq(expenses.supplierId, supplierId));
    // Company-wide expenses come back alongside the store's own. The
    // column is nullable on purpose — an accountant's fee belongs to no
    // single shop — and a plain equality check would hide every one of
    // them the moment a store is selected, which the admin always does.
    if (storeId) {
      clauses.push(
        or(eq(expenses.storeId, storeId), isNull(expenses.storeId))!,
      );
    }

    const where = and(...clauses);

    const rows = await this.db
      .select({
        id: expenses.id,
        spentAt: expenses.spentAt,
        amount: expenses.amount,
        currency: expenses.currency,
        coversFrom: expenses.coversFrom,
        coversTo: expenses.coversTo,
        note: expenses.note,
        receiptKey: expenses.receiptKey,
        storeId: expenses.storeId,
        categoryId: expenses.categoryId,
        categoryName: expenseCategories.name,
        supplierId: expenses.supplierId,
        supplierName: suppliers.name,
        createdAt: expenses.createdAt,
      })
      .from(expenses)
      .leftJoin(
        expenseCategories,
        eq(expenses.categoryId, expenseCategories.id),
      )
      .leftJoin(suppliers, eq(expenses.supplierId, suppliers.id))
      .where(where)
      // Newest spending first, then by insertion for same-day entries so
      // the order is stable rather than whatever the planner returns.
      .orderBy(desc(expenses.spentAt), desc(expenses.createdAt))
      .limit(limit)
      .offset(offset)
      .execute();

    const [totals] = await this.db
      .select({
        count: sql<string>`count(*)`,
        total: sql<string>`COALESCE(sum(${expenses.amount}), 0)`,
      })
      .from(expenses)
      .where(where)
      .execute();

    return {
      // Signed in parallel: one round trip each, and a page of 50 would
      // otherwise serialise into a visible delay.
      data: await Promise.all(rows.map((r) => this.withReceiptUrl(r))),
      total: Number(totals?.count ?? 0),
      /** Sum across the whole filter, not just this page. */
      totalAmount: Number(totals?.total ?? 0),
      limit,
      offset,
    };
  }

  async create(
    companyId: string,
    dto: CreateExpenseInput,
    user?: User,
    ip?: string,
  ) {
    this.assertCoverageValid(dto.coversFrom, dto.coversTo);
    await this.assertCategoryBelongsToCompany(companyId, dto.categoryId);
    if (dto.supplierId) {
      await this.assertSupplierBelongsToCompany(companyId, dto.supplierId);
    }

    const amount = Number(dto.amount);
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new BadRequestException('Amount must be greater than zero');
    }

    const [created] = await this.db
      .insert(expenses)
      .values({
        companyId,
        storeId: dto.storeId ?? null,
        spentAt: dto.spentAt,
        amount: dto.amount,
        coversFrom: dto.coversFrom ?? null,
        coversTo: dto.coversTo ?? null,
        currency: dto.currency ?? 'NGN',
        categoryId: dto.categoryId,
        supplierId: dto.supplierId ?? null,
        note: dto.note ?? null,
        receiptKey: dto.receiptKey ?? null,
      })
      .returning()
      .execute();

    await this.cache.bumpCompanyVersion(companyId);

    if (user && ip) {
      await this.auditService.logAction({
        action: 'create',
        entity: 'expense',
        entityId: created.id,
        userId: user.id,
        ipAddress: ip,
        details: 'Recorded an expense',
        changes: {
          companyId,
          expenseId: created.id,
          amount: created.amount,
          spentAt: created.spentAt,
          categoryId: created.categoryId,
        },
      });
    }

    return this.withReceiptUrl(created);
  }

  async update(
    companyId: string,
    expenseId: string,
    dto: UpdateExpenseInput,
    user?: User,
    ip?: string,
  ) {
    const before = await this.getById(companyId, expenseId);

    // Checked against what is stored, not just what was sent: a patch
    // setting only one of the two dates has to be judged against the
    // other one as it already is.
    this.assertCoverageValid(
      dto.coversFrom !== undefined ? dto.coversFrom : before.coversFrom,
      dto.coversTo !== undefined ? dto.coversTo : before.coversTo,
    );

    if (dto.categoryId) {
      await this.assertCategoryBelongsToCompany(companyId, dto.categoryId);
    }
    if (dto.supplierId) {
      await this.assertSupplierBelongsToCompany(companyId, dto.supplierId);
    }
    if (dto.amount !== undefined) {
      const amount = Number(dto.amount);
      if (!Number.isFinite(amount) || amount <= 0) {
        throw new BadRequestException('Amount must be greater than zero');
      }
    }

    const [updated] = await this.db
      .update(expenses)
      .set({
        ...(dto.spentAt !== undefined ? { spentAt: dto.spentAt } : {}),
        ...(dto.amount !== undefined ? { amount: dto.amount } : {}),
        // Sent as null to turn a prepaid expense back into a one-off, so
        // `!== undefined` rather than a truthiness check.
        ...(dto.coversFrom !== undefined ? { coversFrom: dto.coversFrom } : {}),
        ...(dto.coversTo !== undefined ? { coversTo: dto.coversTo } : {}),
        ...(dto.currency !== undefined ? { currency: dto.currency } : {}),
        ...(dto.categoryId !== undefined ? { categoryId: dto.categoryId } : {}),
        // Sent as null to clear it, so `!== undefined` rather than a
        // truthiness check — a merchant must be able to remove a supplier
        // they attached by mistake.
        ...(dto.supplierId !== undefined ? { supplierId: dto.supplierId } : {}),
        ...(dto.note !== undefined ? { note: dto.note } : {}),
        ...(dto.receiptKey !== undefined ? { receiptKey: dto.receiptKey } : {}),
        ...(dto.storeId !== undefined ? { storeId: dto.storeId } : {}),
        updatedAt: new Date(),
      })
      .where(and(eq(expenses.companyId, companyId), eq(expenses.id, expenseId)))
      .returning()
      .execute();

    if (!updated) throw new NotFoundException('Expense not found');
    await this.cache.bumpCompanyVersion(companyId);

    if (user && ip) {
      await this.auditService.logAction({
        action: 'update',
        entity: 'expense',
        entityId: updated.id,
        userId: user.id,
        ipAddress: ip,
        details: 'Updated an expense',
        changes: { companyId, expenseId: updated.id, before, after: updated },
      });
    }

    return this.withReceiptUrl(updated);
  }

  async remove(companyId: string, expenseId: string, user?: User, ip?: string) {
    const existing = await this.getById(companyId, expenseId);

    await this.db
      .delete(expenses)
      .where(and(eq(expenses.companyId, companyId), eq(expenses.id, expenseId)))
      .execute();

    await this.cache.bumpCompanyVersion(companyId);

    if (user && ip) {
      await this.auditService.logAction({
        action: 'delete',
        entity: 'expense',
        entityId: expenseId,
        userId: user.id,
        ipAddress: ip,
        details: 'Deleted an expense',
        changes: { companyId, expenseId, before: existing },
      });
    }

    return { id: expenseId };
  }

  async getById(companyId: string, expenseId: string) {
    const [row] = await this.db
      .select()
      .from(expenses)
      .where(and(eq(expenses.companyId, companyId), eq(expenses.id, expenseId)))
      .limit(1)
      .execute();

    if (!row) throw new NotFoundException('Expense not found');
    return row;
  }

  private async assertCategoryBelongsToCompany(
    companyId: string,
    categoryId: string,
  ) {
    const [row] = await this.db
      .select({ id: expenseCategories.id })
      .from(expenseCategories)
      .where(
        and(
          eq(expenseCategories.companyId, companyId),
          eq(expenseCategories.id, categoryId),
        ),
      )
      .limit(1)
      .execute();

    if (!row) throw new BadRequestException('Category not found');
  }

  private async assertSupplierBelongsToCompany(
    companyId: string,
    supplierId: string,
  ) {
    const [row] = await this.db
      .select({ id: suppliers.id })
      .from(suppliers)
      .where(
        and(eq(suppliers.companyId, companyId), eq(suppliers.id, supplierId)),
      )
      .limit(1)
      .execute();

    if (!row) throw new BadRequestException('Supplier not found');
  }
}
