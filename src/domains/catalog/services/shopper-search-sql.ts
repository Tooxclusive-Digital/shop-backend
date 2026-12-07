import { sql, type SQL } from 'drizzle-orm';
import {
  categories,
  productCategories,
  productOptionValues,
  productOptions,
  products,
} from 'src/infrastructure/drizzle/schema';
import { parseShopperSearch, termPattern } from '../utils/shopper-search';

/**
 * The storefront search as SQL: which products match what the shopper
 * typed, and the order to show them in (see shopper-search.ts for how
 * the words are read).
 *
 * A product matches when every term is found in its name, description,
 * categories or option values. A name containing the search as typed
 * still matches too, so nothing the old name-only search found is lost.
 *
 * Results whose names hold the most terms come first, then those whose
 * categories do, then the newest: a "Sheet Set" before a bedding set
 * filed under "Sheets", before a towel with a "Bath Sheet" size.
 */
export function shopperSearchSql(opts: {
  companyId: string;
  storeId?: string;
  search: string;
}): { where: SQL; orderBy: SQL[] } {
  const { companyId, storeId, search } = opts;
  const asTyped = sql`${products.name} ILIKE ${`%${search}%`}`;
  const patterns = parseShopperSearch(search).map(termPattern);
  if (!patterns.length) return { where: asTyped, orderBy: [] };

  // The product's searchable text, built once per product (OFFSET 0
  // keeps Postgres from rebuilding it for every term). Tags are stripped
  // from the description so markup can't match.
  const matching = sql`
    SELECT d.id FROM (
      SELECT sp.id, concat_ws(' ',
        sp.name,
        regexp_replace(coalesce(sp.description, ''), '<[^>]*>', ' ', 'g'),
        (SELECT string_agg(c.name, ' ')
           FROM ${productCategories} pc
           JOIN ${categories} c
             ON c.id = pc.category_id
            AND c.company_id = pc.company_id
            AND c.deleted_at IS NULL
          WHERE pc.company_id = sp.company_id
            AND pc.product_id = sp.id),
        (SELECT string_agg(pov.value, ' ')
           FROM ${productOptions} po
           JOIN ${productOptionValues} pov
             ON pov.product_option_id = po.id
            AND pov.company_id = po.company_id
            AND pov.deleted_at IS NULL
          WHERE po.company_id = sp.company_id
            AND po.product_id = sp.id
            AND po.deleted_at IS NULL)
      ) AS doc
      FROM ${products} sp
      WHERE sp.company_id = ${companyId}
        ${storeId ? sql`AND sp.store_id = ${storeId}` : sql``}
        AND sp.deleted_at IS NULL
      OFFSET 0
    ) d
    WHERE ${sql.join(
      patterns.map((p) => sql`d.doc ~* ${p}`),
      sql` AND `,
    )}`;

  const categoryNames = sql`(
    SELECT string_agg(c.name, ' ')
      FROM ${productCategories} pc
      JOIN ${categories} c
        ON c.id = pc.category_id
       AND c.company_id = pc.company_id
       AND c.deleted_at IS NULL
     WHERE pc.company_id = ${products.companyId}
       AND pc.product_id = ${products.id}
  )`;
  const hits = (text: SQL) =>
    sql`(${sql.join(
      patterns.map((p) => sql`(CASE WHEN ${text} ~* ${p} THEN 1 ELSE 0 END)`),
      sql` + `,
    )})`;

  return {
    where: sql`(${asTyped} OR ${products.id} IN (${matching}))`,
    orderBy: [
      sql`${hits(sql`${products.name}`)} DESC`,
      sql`${hits(categoryNames)} DESC`,
    ],
  };
}
