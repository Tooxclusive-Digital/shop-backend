import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { expenses } from 'src/infrastructure/drizzle/schema';
import { CacheService } from 'src/infrastructure/cache/cache.service';
import { AuditLogService } from 'src/infrastructure/audit/audit-log.service';
import { User } from 'src/domains/iam/types/user.type';
import { ExpenseLookupsService } from './expense-lookups.service';
import type { BulkExpenseResult, BulkExpenseRowInput } from './inputs';

/** Excel stores dates as days since 1899-12-30. */
const EXCEL_EPOCH_MS = Date.UTC(1899, 11, 30);
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * A spreadsheet date, in whatever shape the merchant's software wrote it.
 *
 * Returns YYYY-MM-DD, or null when it cannot be read confidently — a
 * guessed date is worse than a rejected row, because a wrong one lands
 * silently in the wrong month's P&L.
 */
function parseSpentAt(value: unknown): string | null {
  if (value == null || value === '') return null;

  // Excel serial. Bounded to a sane range so a stray amount in the date
  // column is rejected rather than read as 1907.
  if (typeof value === 'number' && Number.isFinite(value)) {
    if (value < 10_000 || value > 80_000) return null;
    return new Date(EXCEL_EPOCH_MS + value * DAY_MS).toISOString().slice(0, 10);
  }

  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toISOString().slice(0, 10);
  }

  const text = String(value).trim();
  if (!text) return null;

  // Already ISO.
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(text);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;

  // D/M/Y or D-M-Y. Day-first, not month-first: this is a Nigerian
  // product and every other date in the app renders day-first. An
  // ambiguous 01/09 is read the way the merchant wrote it.
  const dmy = /^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{2,4})$/.exec(text);
  if (dmy) {
    const day = Number(dmy[1]);
    const month = Number(dmy[2]);
    let year = Number(dmy[3]);
    if (year < 100) year += 2000;
    if (month < 1 || month > 12 || day < 1 || day > 31) return null;
    const d = new Date(Date.UTC(year, month - 1, day));
    // Rejects 31/02 rather than rolling it into March.
    if (d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) return null;
    return d.toISOString().slice(0, 10);
  }

  // "12 Sep 2026", "Sep 12 2026" — anything Date can read on its own.
  // Read back in local parts, not through toISOString: Date parses a
  // bare date as local midnight, and converting that to UTC moves it to
  // the previous day for anywhere behind UTC.
  const parsed = new Date(text);
  if (!Number.isNaN(parsed.getTime())) {
    const y = parsed.getFullYear();
    const m = String(parsed.getMonth() + 1).padStart(2, '0');
    const d = String(parsed.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  return null;
}

/**
 * An amount, with whatever a spreadsheet wrapped it in.
 *
 * Strips currency symbols and thousands separators. Deliberately strict
 * about what is left: a misread amount is money in the wrong place, and
 * the mixed-unit bug in order totals is a standing reminder of how long
 * that can go unnoticed.
 */
function parseAmount(value: unknown): string | null {
  if (value == null || value === '') return null;

  if (typeof value === 'number') {
    return Number.isFinite(value) && value > 0 ? value.toFixed(2) : null;
  }

  const cleaned = String(value)
    .trim()
    .replace(/[^\d.,\-]/g, '') // currency symbols, spaces, stray text
    .replace(/,/g, '');

  if (!cleaned || !/^\d*\.?\d+$/.test(cleaned)) return null;

  const n = Number(cleaned);
  if (!Number.isFinite(n) || n <= 0) return null;
  return n.toFixed(2);
}

const text = (value: unknown): string =>
  value == null ? '' : String(value).trim();

/**
 * Importing expenses from a spreadsheet.
 *
 * Separate from ExpensesService: a bulk import is a different shape of
 * problem — it validates every row before writing any, reports per-row
 * failures rather than throwing on the first, and resolves category and
 * supplier names in two queries instead of two per row.
 */
@Injectable()
export class ExpenseImportService {
  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly lookups: ExpenseLookupsService,
    private readonly cache: CacheService,
    private readonly audit: AuditLogService,
  ) {}

  async bulkCreate(
    companyId: string,
    storeId: string | null,
    rows: BulkExpenseRowInput[],
    user?: User,
    ip?: string,
  ): Promise<BulkExpenseResult> {
    if (!rows?.length) throw new BadRequestException('No rows provided.');

    const errors: BulkExpenseResult['errors'] = [];
    const valid: Array<{
      rowNumber: number;
      spentAt: string;
      amount: string;
      category: string;
      supplier: string;
      note: string | null;
      coversFrom: string | null;
      coversTo: string | null;
    }> = [];

    // 1) Validate every row first. Nothing is written until the whole
    //    file has been read, so a bad row halfway down does not leave
    //    half an import behind.
    rows.forEach((row, i) => {
      // +2: one for the header, one because spreadsheets count from 1.
      const rowNumber = i + 2;

      const spentAt = parseSpentAt(row.spentAt);
      // Optional, and all-or-nothing: half a span cannot be apportioned.
      const coversFrom = parseSpentAt(row.coversFrom);
      const coversTo = parseSpentAt(row.coversTo);
      const amount = parseAmount(row.amount);
      const category = text(row.category);

      if (!spentAt) {
        errors.push({
          row: rowNumber,
          message: `Could not read the date "${text(row.spentAt)}"`,
        });
        return;
      }
      if (!amount) {
        errors.push({
          row: rowNumber,
          message: `Could not read the amount "${text(row.amount)}"`,
        });
        return;
      }
      if (!category) {
        errors.push({ row: rowNumber, message: 'Category is required' });
        return;
      }
      if (!!coversFrom !== !!coversTo) {
        errors.push({
          row: rowNumber,
          message: 'A period needs both a start and an end date',
        });
        return;
      }
      if (coversFrom && coversTo && coversTo < coversFrom) {
        errors.push({
          row: rowNumber,
          message: 'The period ends before it starts',
        });
        return;
      }

      valid.push({
        rowNumber,
        spentAt,
        amount,
        category,
        supplier: text(row.supplier),
        note: text(row.note) || null,
        coversFrom,
        coversTo,
      });
    });

    if (!valid.length) {
      return {
        imported: 0,
        skipped: errors.length,
        errors,
        createdCategories: [],
        createdSuppliers: [],
      };
    }

    // 2) Resolve names to ids, creating what is new. Two queries for the
    //    whole file rather than two per row.
    const categoriesBefore = await this.lookups.listCategories(companyId, true);
    const suppliersBefore = await this.lookups.listSuppliers(companyId, true);
    const knownCategories = new Set(
      categoriesBefore.map((c) => c.name.toLowerCase()),
    );
    const knownSuppliers = new Set(
      suppliersBefore.map((s) => s.name.toLowerCase()),
    );

    const categoryIds = await this.lookups.resolveCategoryNames(
      companyId,
      valid.map((v) => v.category),
    );
    const supplierNames = valid.map((v) => v.supplier).filter(Boolean);
    const supplierIds = supplierNames.length
      ? await this.lookups.resolveSupplierNames(companyId, supplierNames)
      : new Map<string, string>();

    // What the merchant should be told was created on their behalf.
    const createdCategories = [
      ...new Set(
        valid
          .map((v) => v.category)
          .filter((n) => !knownCategories.has(n.toLowerCase())),
      ),
    ];
    const createdSuppliers = [
      ...new Set(
        supplierNames.filter((n) => !knownSuppliers.has(n.toLowerCase())),
      ),
    ];

    // 3) One insert for the lot.
    const values = valid.map((v) => ({
      companyId,
      storeId,
      spentAt: v.spentAt,
      amount: v.amount,
      categoryId: categoryIds.get(v.category.toLowerCase())!,
      supplierId: v.supplier
        ? (supplierIds.get(v.supplier.toLowerCase()) ?? null)
        : null,
      note: v.note,
      coversFrom: v.coversFrom,
      coversTo: v.coversTo,
      // A spreadsheet cannot carry an attachment.
      receiptKey: null,
    }));

    const inserted = await this.db
      .insert(expenses)
      .values(values)
      .returning({ id: expenses.id })
      .execute();

    await this.cache.bumpCompanyVersion(companyId);

    if (user) {
      await this.audit.logAction({
        userId: user.id,
        action: 'Expenses Bulk Import',
        entity: 'Expenses',
        details: `Imported ${inserted.length} expense(s) from a spreadsheet`,
        ipAddress: ip,
        changes: {
          imported: inserted.length,
          skipped: errors.length,
          createdCategories,
          createdSuppliers,
        },
      });
    }

    return {
      imported: inserted.length,
      skipped: errors.length,
      errors,
      createdCategories,
      createdSuppliers,
    };
  }
}
