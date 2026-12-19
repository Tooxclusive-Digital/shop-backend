import { Inject, Injectable } from '@nestjs/common';
import { and, eq, isNotNull, isNull, or } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db as DbType } from 'src/infrastructure/drizzle/types/drizzle';
import {
  campaigns,
  deals,
  discountCodes,
  orders,
  quoteRequests,
  storeCreditEntries,
} from 'src/infrastructure/drizzle/schema';

/**
 * Which features a store has used at least once, for Home's "Do more
 * with SalesCenta" cards. A card leaves for good once its feature has
 * been used, by anyone in the store.
 *
 * The plugin switches aren't here: the admin already has them from the
 * nav context.
 */
export type FeatureDiscovery = {
  /** A campaign has gone out (sending counts). */
  campaignSent: boolean;
  /** A quote has been sent to a customer. A storefront request alone doesn't count. */
  quoteSent: boolean;
  /** A sale has been rung up at the till. */
  posSale: boolean;
  /** Store credit has been given to a customer. */
  creditGiven: boolean;
  /** A follow-up (a deal) has been made. */
  followUpMade: boolean;
  /** A discount code has been made, even one since deleted. */
  discountCreated: boolean;
};

@Injectable()
export class FeatureDiscoveryService {
  constructor(@Inject(DRIZZLE) private readonly db: DbType) {}

  async forStore(
    companyId: string,
    storeId: string,
  ): Promise<FeatureDiscovery> {
    const any = async (rows: Promise<unknown[]>) => (await rows).length > 0;

    const [
      campaignSent,
      quoteSent,
      posSale,
      creditGiven,
      followUpMade,
      discountCreated,
    ] = await Promise.all([
      any(
        this.db
          .select({ id: campaigns.id })
          .from(campaigns)
          .where(
            and(
              eq(campaigns.companyId, companyId),
              eq(campaigns.storeId, storeId),
              isNotNull(campaigns.sentAt),
            ),
          )
          .limit(1)
          .execute(),
      ),
      any(
        this.db
          .select({ id: quoteRequests.id })
          .from(quoteRequests)
          .where(
            and(
              eq(quoteRequests.companyId, companyId),
              eq(quoteRequests.storeId, storeId),
              isNotNull(quoteRequests.sentAt),
            ),
          )
          .limit(1)
          .execute(),
      ),
      any(
        this.db
          .select({ id: orders.id })
          .from(orders)
          .where(
            and(
              eq(orders.companyId, companyId),
              eq(orders.storeId, storeId),
              eq(orders.soldAtTill, true),
            ),
          )
          .limit(1)
          .execute(),
      ),
      // Credit written before entries carried a store has none: it
      // counts for every store in the company.
      any(
        this.db
          .select({ id: storeCreditEntries.id })
          .from(storeCreditEntries)
          .where(
            and(
              eq(storeCreditEntries.companyId, companyId),
              or(
                eq(storeCreditEntries.storeId, storeId),
                isNull(storeCreditEntries.storeId),
              ),
            ),
          )
          .limit(1)
          .execute(),
      ),
      any(
        this.db
          .select({ id: deals.id })
          .from(deals)
          .where(
            and(eq(deals.companyId, companyId), eq(deals.storeId, storeId)),
          )
          .limit(1)
          .execute(),
      ),
      any(
        this.db
          .select({ id: discountCodes.id })
          .from(discountCodes)
          .where(
            and(
              eq(discountCodes.companyId, companyId),
              eq(discountCodes.storeId, storeId),
            ),
          )
          .limit(1)
          .execute(),
      ),
    ]);

    return {
      campaignSent,
      quoteSent,
      posSale,
      creditGiven,
      followUpMade,
      discountCreated,
    };
  }
}
