import { inArray, sql } from 'drizzle-orm';
import type { db as Db } from 'src/infrastructure/drizzle/types/drizzle';
import type { AwsService } from 'src/infrastructure/aws/aws.service';
import type { CacheService } from 'src/infrastructure/cache/cache.service';
import { users } from 'src/infrastructure/drizzle/schema';
import {
  orderForWipe,
  readForeignKeys,
  tablesWithColumn,
  type Executor,
  type FkEdge,
  type WipeLogger,
  userFilePrefixes,
} from './company-wipe';

/**
 * Wiping one demo store. SalesCenta keeps a demo company and opens a store
 * in it for each prospect; when a demo has done its job, this deletes the
 * store, its data, its files, and any login made just for it, and leaves
 * the company and its other stores alone.
 *
 * Every table with a store_id is emptied of the store's rows, in an order
 * the foreign keys allow, then the store itself; the rows hanging off them
 * (order lines, product options) go with them by cascade.
 */

/**
 * Rows outside the store's tables that hold one of its rows with RESTRICT:
 * a cart line on its product, a bundle's component, a transfer between its
 * locations. They have no store_id, so they're found through the key and
 * deleted first. Single-column keys only; there are no others today.
 */
export function storeBlockers(
  storeTables: Set<string>,
  edges: FkEdge[],
): FkEdge[] {
  return edges.filter(
    (e) =>
      (e.rule === 'r' || e.rule === 'a') &&
      e.child !== e.parent &&
      !storeTables.has(e.child) &&
      (storeTables.has(e.parent) || e.parent === 'stores') &&
      !!e.childColumn &&
      !!e.parentColumn,
  );
}

/**
 * Deletes the store's rows from every table, then the store. Run it in a
 * transaction: a failure part-way rolls the lot back.
 */
export async function wipeStoreRows(
  tx: Executor,
  storeId: string,
): Promise<{ tables: number; rows: number }> {
  const storeTables = (await tablesWithColumn(tx, 'store_id')).filter(
    (t) => t !== 'stores',
  );
  const edges = await readForeignKeys(tx);
  let rows = 0;

  for (const b of storeBlockers(new Set(storeTables), edges)) {
    const res = await tx.execute(
      b.parent === 'stores'
        ? sql`DELETE FROM ${sql.identifier(b.child)}
              WHERE ${sql.identifier(b.childColumn!)} = ${storeId}`
        : sql`DELETE FROM ${sql.identifier(b.child)}
              WHERE ${sql.identifier(b.childColumn!)} IN (
                SELECT ${sql.identifier(b.parentColumn!)}
                FROM ${sql.identifier(b.parent)}
                WHERE store_id = ${storeId}
              )`,
    );
    rows += res.rowCount ?? 0;
  }

  const order = orderForWipe(storeTables, edges);
  for (const table of order) {
    const res = await tx.execute(
      sql`DELETE FROM ${sql.identifier(table)} WHERE store_id = ${storeId}`,
    );
    rows += res.rowCount ?? 0;
  }
  const res = await tx.execute(sql`DELETE FROM stores WHERE id = ${storeId}`);
  rows += res.rowCount ?? 0;
  return { tables: order.length + 1, rows };
}

/**
 * The store's files in the bucket. Uploads are keyed by company, not by
 * store, so they're found through the rows that hold them: the media
 * library, product photos, invoice PDFs, payment receipts and what
 * customers sent in chats.
 */
export async function storeFileKeys(
  tx: Executor,
  storeId: string,
): Promise<string[]> {
  const res = await tx.execute(sql`
    SELECT storage_key AS key FROM media
      WHERE store_id = ${storeId}
    UNION
    SELECT pi.storage_key FROM product_images pi
      JOIN products p ON p.id = pi.product_id
      WHERE p.store_id = ${storeId}
    UNION
    SELECT d.storage_key FROM invoice_documents d
      JOIN invoices i ON i.id = d.invoice_id
      WHERE i.store_id = ${storeId}
    UNION
    SELECT pdf_storage_key FROM payment_receipts
      WHERE store_id = ${storeId}
    UNION
    SELECT a->>'key' FROM conversation_messages m
      JOIN conversations c ON c.id = m.conversation_id
      CROSS JOIN LATERAL jsonb_array_elements(m.attachments) a
      WHERE c.store_id = ${storeId} AND m.attachments IS NOT NULL
  `);
  return (res.rows as { key: string | null }[])
    .map((r) => r.key)
    .filter((k): k is string => !!k);
}

/**
 * Logins that only reach this store, like one given to a prospect to try
 * their demo. Never the owner, and never anyone who can reach another
 * store, so SalesCenta's own logins in the demo company stay.
 */
export async function storeOnlyLogins(
  tx: Executor,
  companyId: string,
  storeId: string,
): Promise<{ id: string; email: string }[]> {
  const res = await tx.execute(sql`
    SELECT u.id, u.email
    FROM users u
    LEFT JOIN company_roles r ON r.id = u.company_role_id
    WHERE u.company_id = ${companyId}
      AND coalesce(r.name, '') <> 'owner'
      AND EXISTS (
        SELECT 1 FROM user_store_access a
        WHERE a.user_id = u.id AND a.store_id = ${storeId}
      )
      AND NOT EXISTS (
        SELECT 1 FROM user_store_access a
        WHERE a.user_id = u.id AND a.store_id <> ${storeId}
      )
  `);
  return res.rows as { id: string; email: string }[];
}

export type StoreWipeResult = {
  tables: number;
  rows: number;
  files: number;
  /** Emails of the logins deleted with the store. */
  logins: string[];
};

/**
 * Deletes the store, its data, its files and its own logins. Files go
 * after the rows commit, so a failed wipe never leaves a live store with
 * its images gone; a file that won't delete is logged, not fatal.
 */
export async function wipeStore(
  deps: { db: Db; aws: AwsService; cache?: CacheService; logger: WipeLogger },
  store: { id: string; companyId: string },
): Promise<StoreWipeResult> {
  const { db, aws, cache, logger } = deps;

  const { counts, keys, logins } = await db.transaction(async (tx) => {
    const logins = await storeOnlyLogins(tx, store.companyId, store.id);
    const keys = await storeFileKeys(tx, store.id);
    const counts = await wipeStoreRows(tx, store.id);
    if (logins.length) {
      await tx.delete(users).where(
        inArray(
          users.id,
          logins.map((l) => l.id),
        ),
      );
    }
    return { counts, keys, logins };
  });

  let files = 0;
  try {
    files += await aws.deleteKeys(keys);
  } catch (err) {
    logger.warn(
      `Store wipe ${store.id}: couldn't delete ${keys.length} files: ${(err as Error).message}`,
    );
  }
  // Profile photos of the deleted logins, keyed by their id or email.
  for (const prefix of userFilePrefixes(logins)) {
    try {
      files += await aws.deletePrefix(prefix);
    } catch (err) {
      logger.warn(
        `Store wipe ${store.id}: couldn't delete files under ${prefix}: ${(err as Error).message}`,
      );
    }
  }

  // Cached storefront lookups for the store's addresses expire on their
  // own within a minute; bumping drops the company-scoped ones now.
  await cache?.bumpCompanyVersion(store.companyId).catch(() => undefined);

  return { ...counts, files, logins: logins.map((l) => l.email) };
}
