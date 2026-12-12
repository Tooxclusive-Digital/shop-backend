import { sql, type SQL } from 'drizzle-orm';
import { productReviews } from 'src/infrastructure/drizzle/schema';

/**
 * True when the Reviews plugin is on for the reviewed product's store, as
 * a condition for the rating counts on products: off, the storefront shows
 * no stars. On means on for the company (off is the default, so no row
 * means off, as isPluginEnabled reads it) and not switched off for the
 * product's store (plugins.reviews.stores, see
 * CompanySettingsService.pluginForStore).
 */
export const reviewsPluginOn = (): SQL => sql`(EXISTS (
  SELECT 1 FROM company_settings cs
  WHERE cs.company_id = ${productReviews.companyId}
    AND cs.key = 'plugins.reviews'
    AND cs.value = 'true'::jsonb
) AND NOT EXISTS (
  SELECT 1 FROM company_settings css
  JOIN products p ON p.id = ${productReviews.productId}
  WHERE css.company_id = ${productReviews.companyId}
    AND css.key = 'plugins.reviews.stores'
    AND css.value -> (p.store_id::text) ->> 'enabled' = 'false'
))`;

/**
 * True when Reviews isn't switched off at a store, for a query that
 * already knows the company has the plugin on. Pass the row's company and
 * store columns.
 */
export const reviewsOnAtStore = (
  companyId: SQL,
  storeId: SQL,
): SQL => sql`NOT EXISTS (
  SELECT 1 FROM company_settings css
  WHERE css.company_id = ${companyId}
    AND css.key = 'plugins.reviews.stores'
    AND css.value -> (${storeId}::text) ->> 'enabled' = 'false'
)`;
