import { Inject, Injectable } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { orders } from 'src/infrastructure/drizzle/schema';
import { CompanySubscriptionsService } from 'src/domains/subscriptions/services/company-subscriptions.service';
import { CompanySettingsService } from 'src/domains/company-settings/company-settings.service';
import { ProductsService } from 'src/domains/catalog/services/products.service';
import { InventoryLocationsService } from 'src/domains/commerce/inventory/services/inventory-locations.service';
import type { PluginKey } from 'src/domains/company-settings/plugins.registry';

export type NavContext = {
  plan: {
    name: string | null;
    status: string | null;
    /** Only ever set while trialing; the backend clears it on activation. */
    trialEndsAt: string | null;
    currentPeriodEnd: string | null;
  };
  /** Any of the company's stores takes bookings (see takesBookings). */
  bookingsEnabled: boolean;
  /** Opt-in features, keyed as in plugins.registry.ts. */
  plugins: Record<PluginKey, boolean>;
  /**
   * Facts about what this company has, as distinct from what it is
   * entitled to. A plan says a feature exists; these say whether it can
   * do anything yet — Transfers with one location is an empty form.
   */
  capabilities: {
    hasProducts: boolean;
    hasMultipleLocations: boolean;
    /** Has sold at a till (the web till or the POS app). Until then a
     * product's "Point of sale" switch is for something it doesn't use. */
    hasPosSales: boolean;
  };
};

/**
 * Everything the admin sidebar needs to decide what to render, in one
 * call.
 *
 * It grew the other way: the plan came from /subscriptions/me, plugins
 * from /company-settings/plugins, and hasProducts was bolted onto the
 * subscription response because that was the call already being made.
 * Five requests to draw a nav, with flags scattered across two of them
 * by accident of history rather than by design.
 *
 * Badge counts are deliberately NOT here. They are store-scoped,
 * permission-gated and change constantly — an order arrives, the badge
 * moves — where everything in this response changes rarely and belongs
 * to the company. One endpoint would mean one cache policy, so keeping
 * a badge live would refetch the plan and every plugin with it.
 *
 * The mobile app needs the same answers and currently derives them its
 * own way; this is meant to serve both.
 */
@Injectable()
export class NavService {
  constructor(
    private readonly subscriptions: CompanySubscriptionsService,
    private readonly settings: CompanySettingsService,
    private readonly products: ProductsService,
    private readonly locations: InventoryLocationsService,
    @Inject(DRIZZLE) private readonly db: db,
  ) {}

  /** Any order sold at a till. Stops at the first row. */
  private async hasPosSales(companyId: string): Promise<boolean> {
    const [row] = await this.db
      .select({ one: sql<number>`1` })
      .from(orders)
      .where(and(eq(orders.companyId, companyId), eq(orders.soldAtTill, true)))
      .limit(1)
      .execute();
    return !!row;
  }

  async getContext(companyId: string): Promise<NavContext> {
    // Every one of these is individually cached and versioned by
    // company, so the fan-out costs little after the first call and the
    // existing bumpCompanyVersion invalidation keeps working untouched.
    const [subscription, hasProducts, hasMultipleLocations, hasPosSales] =
      await Promise.all([
        this.subscriptions.getWithPlan(companyId),
        this.products.hasAnyProduct(companyId),
        this.locations.hasMultipleLocations(companyId),
        this.hasPosSales(companyId),
      ]);

    // Sequenced after the subscription rather than alongside it: some
    // plugins are on outright for a plan regardless of their setting
    // (invoicing on Enterprise), and resolving that needs the plan name.
    const [plugins, bookingsEnabled] = await Promise.all([
      this.settings.getPlugins(companyId, subscription?.plan?.name ?? null),
      this.settings.takesBookings(companyId, subscription?.bookingsEnabled),
    ]);

    return {
      plan: {
        name: subscription?.plan?.name ?? null,
        status: subscription?.status ?? null,
        trialEndsAt: subscription?.trialEndsAt
          ? new Date(subscription.trialEndsAt).toISOString()
          : null,
        currentPeriodEnd: subscription?.currentPeriodEnd
          ? new Date(subscription.currentPeriodEnd).toISOString()
          : null,
      },
      bookingsEnabled,
      plugins,
      capabilities: { hasProducts, hasMultipleLocations, hasPosSales },
    };
  }
}
