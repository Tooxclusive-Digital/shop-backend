import { eq } from 'drizzle-orm';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { companies, stores } from 'src/infrastructure/drizzle/schema';

// Loose on purpose: it only has to keep a typo out of the Reply-To header.
const EMAIL = /^[^\s@<>",;]+@[^\s@<>",;]+\.[^\s@<>",;]+$/;

/**
 * Where a customer's reply to a store's mail goes.
 *
 * A store's mail goes out on a platform address (hello@salescenta.com, or
 * a mailbox on the store's own domain that nobody reads), so without a
 * Reply-To a customer answering "payment received" wrote to SalesCenta
 * instead of the shop. The store's email (Settings → Stores) wins, then
 * the company's billing email; with neither, Reply-To stays off.
 */
export async function storeReplyTo(
  database: db,
  storeId: string | null | undefined,
): Promise<string | undefined> {
  if (!storeId) return undefined;

  const [row] = await database
    .select({
      storeEmail: stores.storeEmail,
      billingEmail: companies.billingEmail,
    })
    .from(stores)
    .innerJoin(companies, eq(companies.id, stores.companyId))
    .where(eq(stores.id, storeId))
    .limit(1)
    .execute();

  for (const candidate of [row?.storeEmail, row?.billingEmail]) {
    const email = candidate?.trim();
    if (email && EMAIL.test(email)) return email;
  }
  return undefined;
}
