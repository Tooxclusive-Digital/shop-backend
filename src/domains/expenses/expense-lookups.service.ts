import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  expenseCategories,
  suppliers,
} from 'src/infrastructure/drizzle/schema';
import { CacheService } from 'src/infrastructure/cache/cache.service';
import {
  CreateExpenseCategoryInput,
  CreateSupplierInput,
  UpdateExpenseCategoryInput,
  UpdateSupplierInput,
} from './inputs';

/**
 * Categories and suppliers.
 *
 * One service for both because they are the same table twice — a
 * company-scoped name with a soft-delete flag. Splitting them would
 * duplicate every method to no benefit.
 */
@Injectable()
export class ExpenseLookupsService {
  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly cache: CacheService,
  ) {}

  private tags(companyId: string) {
    return [`company:${companyId}:expenses`];
  }

  // ---------------- Bulk resolution ----------------

  /**
   * Names to ids, creating what does not exist yet.
   *
   * For the spreadsheet import, where a file of 300 rows might reference
   * six categories. Calling createCategory per row would be 300 round
   * trips to resolve six things, so this reads the whole set once,
   * inserts only the genuinely new names, and reads back once more.
   *
   * Matching is on lower(name), the same as the unique index and the
   * single-row path — so "Rent", "rent" and "RENT" in one file resolve to
   * one category rather than three.
   */
  private async resolveNames(
    companyId: string,
    table: typeof expenseCategories | typeof suppliers,
    names: string[],
  ): Promise<Map<string, string>> {
    const wanted = new Map<string, string>();
    for (const raw of names) {
      const name = raw?.trim();
      if (name) wanted.set(name.toLowerCase(), name);
    }
    if (!wanted.size) return new Map();

    const existing = await this.db
      .select({ id: table.id, name: table.name, isActive: table.isActive })
      .from(table)
      .where(
        and(
          eq(table.companyId, companyId),
          // inArray, not `= ANY(${array})`: drizzle binds a JS array as a
          // single parameter, so Postgres tried to read the string "rent"
          // as an array literal and failed. inArray expands it to a
          // parameter per element, which is both correct and still bound —
          // these names come straight from an uploaded spreadsheet.
          inArray(sql`lower(${table.name})`, [...wanted.keys()]),
        ),
      )
      .execute();

    const byLower = new Map<string, { id: string; isActive: boolean }>();
    for (const row of existing) {
      byLower.set(row.name.toLowerCase(), {
        id: row.id,
        isActive: row.isActive,
      });
    }

    // A name reused after being archived comes back, matching the
    // single-row path — otherwise an import silently writes against a
    // category the merchant cannot see.
    const toRevive = [...byLower.values()]
      .filter((r) => !r.isActive)
      .map((r) => r.id);
    if (toRevive.length) {
      await this.db
        .update(table)
        .set({ isActive: true, updatedAt: new Date() })
        .where(and(eq(table.companyId, companyId), inArray(table.id, toRevive)))
        .execute();
    }

    const missing = [...wanted.entries()]
      .filter(([lower]) => !byLower.has(lower))
      .map(([, name]) => ({ companyId, name }));

    if (missing.length) {
      const created = await this.db
        .insert(table)
        .values(missing)
        .onConflictDoNothing()
        .returning({ id: table.id, name: table.name })
        .execute();

      for (const row of created) {
        byLower.set(row.name.toLowerCase(), { id: row.id, isActive: true });
      }
      await this.cache.bumpCompanyVersion(companyId);
    }

    const out = new Map<string, string>();
    for (const [lower, entry] of byLower) out.set(lower, entry.id);
    return out;
  }

  /** Category names to ids, creating any that are new. */
  resolveCategoryNames(companyId: string, names: string[]) {
    return this.resolveNames(companyId, expenseCategories, names);
  }

  /** Supplier names to ids, creating any that are new. */
  resolveSupplierNames(companyId: string, names: string[]) {
    return this.resolveNames(companyId, suppliers, names);
  }

  // ---------------- Categories ----------------

  async listCategories(companyId: string, includeInactive = false) {
    return this.cache.getOrSetVersioned(
      companyId,
      ['expenses', 'categories', includeInactive ? 'all' : 'active'],
      async () => {
        const clauses = [eq(expenseCategories.companyId, companyId)];
        if (!includeInactive) {
          clauses.push(eq(expenseCategories.isActive, true));
        }
        return this.db
          .select()
          .from(expenseCategories)
          .where(and(...clauses))
          .orderBy(asc(expenseCategories.name))
          .execute();
      },
      { tags: this.tags(companyId) },
    );
  }

  /**
   * Create, or return the existing row of the same name.
   *
   * The admin creates these inline from a combobox, so a merchant typing
   * a name that already exists is an ordinary thing to do — not an
   * error worth interrupting them for. Reusing also means a race between
   * two tabs cannot produce a duplicate.
   */
  async createCategory(companyId: string, dto: CreateExpenseCategoryInput) {
    const name = dto.name?.trim();
    if (!name) throw new BadRequestException('Category name is required');

    const [created] = await this.db
      .insert(expenseCategories)
      .values({ companyId, name })
      .onConflictDoNothing()
      .returning()
      .execute();

    await this.cache.bumpCompanyVersion(companyId);

    if (created) return created;

    // onConflictDoNothing returns nothing when the name is taken, so the
    // existing row is read back. Matched on lower(name), like the index —
    // an exact match would miss the "MTN" that blocked "mtn" and leave
    // the caller with nothing.
    const [existing] = await this.db
      .select()
      .from(expenseCategories)
      .where(
        and(
          eq(expenseCategories.companyId, companyId),
          sql`lower(${expenseCategories.name}) = lower(${name})`,
        ),
      )
      .limit(1)
      .execute();

    if (!existing) {
      throw new BadRequestException('Could not create that category');
    }

    // A name reused after being archived comes back rather than staying
    // hidden — otherwise a merchant retypes it and nothing appears.
    if (!existing.isActive) {
      const [revived] = await this.db
        .update(expenseCategories)
        .set({ isActive: true, updatedAt: new Date() })
        .where(eq(expenseCategories.id, existing.id))
        .returning()
        .execute();
      await this.cache.bumpCompanyVersion(companyId);
      return revived;
    }

    return existing;
  }

  async updateCategory(
    companyId: string,
    categoryId: string,
    dto: UpdateExpenseCategoryInput,
  ) {
    const [updated] = await this.db
      .update(expenseCategories)
      .set({
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(expenseCategories.companyId, companyId),
          eq(expenseCategories.id, categoryId),
        ),
      )
      .returning()
      .execute();

    if (!updated) throw new NotFoundException('Category not found');
    await this.cache.bumpCompanyVersion(companyId);
    return updated;
  }

  // ---------------- Suppliers ----------------

  async listSuppliers(companyId: string, includeInactive = false) {
    return this.cache.getOrSetVersioned(
      companyId,
      ['expenses', 'suppliers', includeInactive ? 'all' : 'active'],
      async () => {
        const clauses = [eq(suppliers.companyId, companyId)];
        if (!includeInactive) clauses.push(eq(suppliers.isActive, true));
        return this.db
          .select()
          .from(suppliers)
          .where(and(...clauses))
          .orderBy(asc(suppliers.name))
          .execute();
      },
      { tags: this.tags(companyId) },
    );
  }

  /** Same reuse-or-create rule as categories — see createCategory. */
  async createSupplier(companyId: string, dto: CreateSupplierInput) {
    const name = dto.name?.trim();
    if (!name) throw new BadRequestException('Supplier name is required');

    const [created] = await this.db
      .insert(suppliers)
      .values({ companyId, name })
      .onConflictDoNothing()
      .returning()
      .execute();

    await this.cache.bumpCompanyVersion(companyId);
    if (created) return created;

    const [existing] = await this.db
      .select()
      .from(suppliers)
      .where(
        and(
          eq(suppliers.companyId, companyId),
          sql`lower(${suppliers.name}) = lower(${name})`,
        ),
      )
      .limit(1)
      .execute();

    if (!existing) {
      throw new BadRequestException('Could not create that supplier');
    }

    if (!existing.isActive) {
      const [revived] = await this.db
        .update(suppliers)
        .set({ isActive: true, updatedAt: new Date() })
        .where(eq(suppliers.id, existing.id))
        .returning()
        .execute();
      await this.cache.bumpCompanyVersion(companyId);
      return revived;
    }

    return existing;
  }

  async updateSupplier(
    companyId: string,
    supplierId: string,
    dto: UpdateSupplierInput,
  ) {
    const [updated] = await this.db
      .update(suppliers)
      .set({
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
        updatedAt: new Date(),
      })
      .where(
        and(eq(suppliers.companyId, companyId), eq(suppliers.id, supplierId)),
      )
      .returning()
      .execute();

    if (!updated) throw new NotFoundException('Supplier not found');
    await this.cache.bumpCompanyVersion(companyId);
    return updated;
  }
}
