import { and, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  inventoryItems,
  inventoryLocations,
  inventoryMovements,
  products,
  productVariants,
} from 'src/infrastructure/drizzle/schema';

const INSERT_BATCH = 1000;

/**
 * Lists variants at their store's locations at 0, so a location can hold
 * a variant from the start, with no transfer first. Rows already there
 * are left alone, stock included. Skips bundles (their stock is their
 * components'), inactive or deleted variants, deleted products, and
 * inactive or deleted locations.
 *
 * Narrow it with `variantIds` for new variants, or `locationId` for a new
 * location.
 */
export async function trackVariantsAtLocations(
  exec: db,
  scope: {
    companyId: string;
    storeId: string;
    variantIds?: string[];
    locationId?: string;
  },
) {
  const { companyId, storeId, variantIds, locationId } = scope;

  const pairs = await exec
    .select({
      productVariantId: productVariants.id,
      locationId: inventoryLocations.id,
    })
    .from(productVariants)
    .innerJoin(
      products,
      and(
        eq(products.id, productVariants.productId),
        isNull(products.deletedAt),
        ne(products.productType, 'bundle'),
      ),
    )
    .innerJoin(
      inventoryLocations,
      and(
        eq(inventoryLocations.companyId, companyId),
        eq(inventoryLocations.storeId, storeId),
        eq(inventoryLocations.isActive, true),
        isNull(inventoryLocations.deletedAt),
        locationId ? eq(inventoryLocations.id, locationId) : undefined,
      ),
    )
    .where(
      and(
        eq(productVariants.companyId, companyId),
        eq(productVariants.storeId, storeId),
        eq(productVariants.isActive, true),
        isNull(productVariants.deletedAt),
        variantIds ? inArray(productVariants.id, variantIds) : undefined,
      ),
    )
    .execute();

  for (let i = 0; i < pairs.length; i += INSERT_BATCH) {
    await exec
      .insert(inventoryItems)
      .values(
        pairs
          .slice(i, i + INSERT_BATCH)
          .map((pair) => ({ ...pair, companyId, storeId })),
      )
      .onConflictDoNothing()
      .execute();
  }
}

/**
 * True for a row that only says the location could hold the variant: at
 * 0, nothing reserved, no low-stock threshold, and its stock has never
 * moved there. Every variant has a row at every location, so a 0 on its
 * own doesn't mean a shop has run out. This is "Not stocked": left out of
 * low stock and the stock reports, where a variant that sold out stays.
 *
 * Only for queries on inventory_items that select from more than one
 * table or use it in a WHERE: Drizzle drops table names from a
 * single-table select, which would break the subquery.
 */
export const neverStockedHere = sql<boolean>`(
  ${inventoryItems.available} <= 0
  AND ${inventoryItems.reserved} <= 0
  AND ${inventoryItems.safetyStock} <= 0
  AND NOT EXISTS (
    SELECT 1 FROM ${inventoryMovements}
    WHERE ${inventoryMovements.companyId} = ${inventoryItems.companyId}
      AND ${inventoryMovements.locationId} = ${inventoryItems.locationId}
      AND ${inventoryMovements.productVariantId} = ${inventoryItems.productVariantId}
      AND ${inventoryMovements.deltaAvailable} <> 0
  )
)`;

/**
 * Leaves out deleted variants and the variants of deleted products.
 * Deleting only marks them, so their stock rows stay for the records;
 * anything listing what a store holds now needs this. For queries that
 * join product_variants and products.
 */
export const notRemoved = and(
  isNull(productVariants.deletedAt),
  isNull(products.deletedAt),
)!;
