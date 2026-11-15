import { eq, sql } from 'drizzle-orm';
import type { db as Db } from 'src/infrastructure/drizzle/types/drizzle';
import type { AwsService } from 'src/infrastructure/aws/aws.service';
import type { CacheService } from 'src/infrastructure/cache/cache.service';
import {
  merchantWalletEntries,
  users,
} from 'src/infrastructure/drizzle/schema';
import { summarize } from 'src/domains/billing/wallet/wallet-ledger';

/**
 * Deleting a company and everything it owns, when the owner deletes their
 * account (the App Store requires that). Plain functions rather than a
 * service so AuthModule can use them without importing CompaniesModule.
 * Wiping one demo store (store-wipe.ts) shares the foreign-key ordering.
 *
 * Deleting the companies row alone isn't enough. Invoices and order lines
 * hold their company with ON DELETE RESTRICT, so any company that has sold
 * something can't be deleted that way, and a few tables carry a company_id
 * with no foreign key at all, so the cascade would leave them behind.
 * Instead every table with a company_id is emptied of the company's rows,
 * in an order the foreign keys allow, then the company itself.
 */

/** pg_constraint.confdeltype: a no action, r restrict, c cascade, n set null, d set default. */
export type FkRule = 'a' | 'r' | 'c' | 'n' | 'd';
export type FkEdge = {
  child: string;
  parent: string;
  rule: FkRule;
  /** The linking columns, for single-column keys (null otherwise). */
  childColumn?: string | null;
  parentColumn?: string | null;
};

/**
 * The order to delete a company's tables in. A row that RESTRICTs (or NO
 * ACTIONs) its parent has to go before the parent does — and before any
 * table whose delete would cascade down to that parent, since the cascade
 * hits the same check. Cascade and set-null links never block, so they
 * only matter for working out where the cascades reach. Ties go
 * alphabetically, so the order is stable; a cycle (none today) goes last
 * and Postgres refuses it, rolling the wipe back.
 */
export function orderForWipe(tables: string[], edges: FkEdge[]): string[] {
  const inScope = new Set(tables);
  const cascadeChildren = new Map<string, string[]>();
  for (const e of edges) {
    if (e.rule !== 'c' || e.child === e.parent) continue;
    const kids = cascadeChildren.get(e.parent) ?? [];
    kids.push(e.child);
    cascadeChildren.set(e.parent, kids);
  }

  // Every table a delete from `table` cascades into, itself included.
  const reach = (table: string): Set<string> => {
    const seen = new Set([table]);
    const stack = [table];
    while (stack.length) {
      for (const kid of cascadeChildren.get(stack.pop()!) ?? []) {
        if (!seen.has(kid)) {
          seen.add(kid);
          stack.push(kid);
        }
      }
    }
    return seen;
  };
  const reaches = new Map(tables.map((t) => [t, reach(t)]));

  // first → then: `first` must be emptied before `then`.
  const mustPrecede = new Map<string, Set<string>>();
  const waitingOn = new Map(tables.map((t) => [t, 0]));
  for (const e of edges) {
    if ((e.rule !== 'r' && e.rule !== 'a') || e.child === e.parent) continue;
    if (!inScope.has(e.child)) continue;
    for (const t of tables) {
      if (t === e.child || !reaches.get(t)!.has(e.parent)) continue;
      const after = mustPrecede.get(e.child) ?? new Set<string>();
      if (after.has(t)) continue;
      after.add(t);
      mustPrecede.set(e.child, after);
      waitingOn.set(t, waitingOn.get(t)! + 1);
    }
  }

  const ready = tables.filter((t) => waitingOn.get(t) === 0).sort();
  const order: string[] = [];
  while (ready.length) {
    const next = ready.shift()!;
    order.push(next);
    for (const t of mustPrecede.get(next) ?? []) {
      const left = waitingOn.get(t)! - 1;
      waitingOn.set(t, left);
      if (left === 0) {
        ready.push(t);
        ready.sort();
      }
    }
  }
  const stuck = tables.filter((t) => !order.includes(t)).sort();
  return [...order, ...stuck];
}

export type Executor = Pick<Db, 'execute'>;

/** The live schema's tables that have `column`, read from Postgres. */
export async function tablesWithColumn(
  tx: Executor,
  column: string,
): Promise<string[]> {
  const res = await tx.execute(sql`
    SELECT c.table_name AS name
    FROM information_schema.columns c
    JOIN information_schema.tables t
      ON t.table_schema = c.table_schema AND t.table_name = c.table_name
    WHERE c.table_schema = 'public'
      AND c.column_name = ${column}
      AND t.table_type = 'BASE TABLE'
  `);
  return (res.rows as { name: string }[]).map((r) => r.name);
}

/** The live schema's foreign keys, read from Postgres. */
export async function readForeignKeys(tx: Executor): Promise<FkEdge[]> {
  const res = await tx.execute(sql`
    SELECT child.relname AS child, parent.relname AS parent, con.confdeltype AS rule,
      CASE WHEN array_length(con.conkey, 1) = 1 THEN ca.attname END AS "childColumn",
      CASE WHEN array_length(con.confkey, 1) = 1 THEN pa.attname END AS "parentColumn"
    FROM pg_constraint con
    JOIN pg_class child ON child.oid = con.conrelid
    JOIN pg_class parent ON parent.oid = con.confrelid
    JOIN pg_namespace n ON n.oid = child.relnamespace
    LEFT JOIN pg_attribute ca
      ON ca.attrelid = con.conrelid AND ca.attnum = con.conkey[1]
    LEFT JOIN pg_attribute pa
      ON pa.attrelid = con.confrelid AND pa.attnum = con.confkey[1]
    WHERE con.contype = 'f' AND n.nspname = 'public'
  `);
  return res.rows as FkEdge[];
}

async function readWipePlan(tx: Executor): Promise<string[]> {
  const tables = (await tablesWithColumn(tx, 'company_id')).filter(
    (name) => name !== 'companies',
  );
  return orderForWipe(tables, await readForeignKeys(tx));
}

/**
 * Deletes the company's rows from every table, then the company. Run it
 * in a transaction: a failure part-way rolls the lot back.
 */
export async function wipeCompanyRows(
  tx: Executor,
  companyId: string,
): Promise<{ tables: number; rows: number }> {
  const order = await readWipePlan(tx);
  let rows = 0;

  // Tables keyed only by store, found through the company's stores before
  // those go. Most also cascade from stores, but blog_posts has neither a
  // company_id nor a foreign key, so without this a deleted company's
  // posts (and their slugs, unique across every store) stayed behind.
  const companyTables = new Set(order);
  const storeOnly = (await tablesWithColumn(tx, 'store_id'))
    .filter((t) => !companyTables.has(t) && t !== 'stores')
    .sort();
  for (const table of storeOnly) {
    const res = await tx.execute(
      sql`DELETE FROM ${sql.identifier(table)} WHERE store_id IN (SELECT id FROM stores WHERE company_id = ${companyId})`,
    );
    rows += res.rowCount ?? 0;
  }

  for (const table of order) {
    const res = await tx.execute(
      sql`DELETE FROM ${sql.identifier(table)} WHERE company_id = ${companyId}`,
    );
    rows += res.rowCount ?? 0;
  }
  const res = await tx.execute(
    sql`DELETE FROM companies WHERE id = ${companyId}`,
  );
  rows += res.rowCount ?? 0;
  return { tables: storeOnly.length + order.length + 1, rows };
}

/**
 * Where a company's uploads live in the bucket. Uploads have been keyed a
 * few ways over time: by company id under companies/ or company-, by bare
 * company id, and profile photos by the user's email or id. Emails are
 * unique across SalesCenta, so a user's prefix is only ever theirs.
 */
export function companyFilePrefixes(
  companyId: string,
  people: { id: string; email: string | null }[],
): string[] {
  return [
    ...new Set([
      `companies/${companyId}/`,
      `company-${companyId}/`,
      `${companyId}/`,
      ...userFilePrefixes(people),
    ]),
  ];
}

/** Where users' profile photos live: under their id or their email. */
export function userFilePrefixes(
  people: { id: string; email: string | null }[],
): string[] {
  return people.flatMap((p) =>
    p.email ? [`${p.id}/`, `${p.email.toLowerCase()}/`] : [`${p.id}/`],
  );
}

export type WipeLogger = { warn: (message: string) => void };

/**
 * What SalesCenta still owes the company from sales it made as the seller
 * (held, available, or in a payout not yet paid), in kobo.
 */
export async function walletOwedMinor(
  db: Db,
  companyId: string,
): Promise<number> {
  const rows = await db
    .select({
      status: merchantWalletEntries.status,
      amountMinor: merchantWalletEntries.amountMinor,
      payoutId: merchantWalletEntries.payoutId,
    })
    .from(merchantWalletEntries)
    .where(eq(merchantWalletEntries.companyId, companyId))
    .execute();
  const b = summarize(rows);
  return b.heldMinor + b.availableMinor + b.inPayoutMinor;
}

export type WipeResult = {
  tables: number;
  rows: number;
  files: number;
};

/**
 * Deletes the company, its data, and its uploaded files. Files go after
 * the rows commit, so a failed wipe never leaves a live company with its
 * images gone; a file that won't delete is logged, not fatal; the rows
 * that pointed at it are already gone.
 */
export async function wipeCompany(
  deps: { db: Db; aws: AwsService; cache?: CacheService; logger: WipeLogger },
  companyId: string,
): Promise<WipeResult> {
  const { db, aws, cache, logger } = deps;

  const people = await db
    .select({ id: users.id, email: users.email })
    .from(users)
    .where(eq(users.companyId, companyId))
    .execute();

  const counts = await db.transaction((tx) => wipeCompanyRows(tx, companyId));

  let files = 0;
  for (const prefix of companyFilePrefixes(companyId, people)) {
    try {
      files += await aws.deletePrefix(prefix);
    } catch (err) {
      logger.warn(
        `Company wipe ${companyId}: couldn't delete files under ${prefix}: ${(err as Error).message}`,
      );
    }
  }

  // Cached storefront lookups for the company's addresses expire on their
  // own within a minute; bumping drops the company-scoped ones now.
  await cache?.bumpCompanyVersion(companyId).catch(() => undefined);

  return { ...counts, files };
}
