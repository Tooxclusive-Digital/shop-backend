import { sql, type SQL } from 'drizzle-orm';
import { productReviews } from 'src/infrastructure/drizzle/schema';

/**
 * True when the company has the Reviews plugin on, as a condition for
 * the rating counts on products: off, the storefront shows no stars.
 * Off is the default, so no row means off (as isPluginEnabled reads it).
 */
export const reviewsPluginOn = (): SQL => sql`EXISTS (
  SELECT 1 FROM company_settings cs
  WHERE cs.company_id = ${productReviews.companyId}
    AND cs.key = 'plugins.reviews'
    AND cs.value = 'true'::jsonb
)`;
