import { and, eq, gt, inArray, isNotNull, or, sql, isNull } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import * as schema from 'src/infrastructure/drizzle/schema';
import {
  appVersionAtLeast,
  isBrowser,
} from 'src/infrastructure/app-version/app-version';
import type { PlanFeatureKey } from 'src/domains/subscriptions/plan-feature-key';

/**
 * Features a merchant opts into, rather than ones we assume.
 *
 * A shop selling handmade goods never prints a barcode; a consultant
 * taking appointments never sends a campaign. Showing all of it to
 * everyone made the product feel like homework on signup, and in the
 * barcode case it also cost real work — a PNG rendered and uploaded to
 * S3 for every variant of every product, for merchants who would never
 * print a label.
 *
 * State lives in company_settings under the `plugins.` prefix, beside
 * `onboarding.` and `security.`: new plugins are rows, not columns, so
 * adding one later is a constant rather than a migration. (This is also
 * why plugins are not on company_subscriptions like bookings_enabled is
 * — the plan governs what is *available*, a plugin governs what the
 * merchant has *turned on*, and those are different questions.)
 */
export type PluginKey =
  | 'barcodes'
  | 'bundles'
  | 'loyalty'
  | 'payment_links'
  | 'campaigns'
  | 'blog'
  | 'invoicing'
  | 'abandoned_carts'
  | 'follow_ups'
  | 'reviews'
  | 'bought_by'
  | 'deliveries';

export type PluginDefinition = {
  key: PluginKey;
  /**
   * The company_settings key this reads and writes.
   *
   * Almost always `plugins.<key>`. Invoicing is the exception: it
   * predates this registry, already has enforcement reading
   * billing.invoicing_enabled across orders and payments, and is live
   * on real companies — so it keeps its key rather than being migrated
   * for tidiness. The registry is what makes it visible here; the key
   * can be renamed later as its own piece of work.
   */
  settingKey?: string;
  /**
   * Plans where this is on regardless of the setting.
   *
   * Only invoicing: Enterprise has had real invoicing unconditionally
   * since long before this registry (see isInvoicingEnabled), so
   * resolving it from the setting alone would hide Invoices from an
   * Enterprise merchant who never wrote the key. Deliberately a flat
   * list rather than a general plan system — one entry needs it.
   */
  alwaysOnForPlans?: readonly string[];
  /**
   * Sold separately, outside any plan. Available only while the company
   * has an active `subscription_addons` row whose `grants_plugin` names
   * this key; without one it reads as off and cannot be turned on. With
   * one, the merchant still turns it on themselves, like any plugin.
   *
   * An add-on rather than a plan feature because a plan change reprices
   * every company on the plan; the add-on is billed per company and ends
   * on its own date, after which the plugin reads as off again with
   * nothing to switch.
   */
  requiresAddon?: boolean;
  /**
   * Needs a plan with this feature. Below it the plugin can't be turned
   * on, and the Plugins page says which plan it needs. The plan alone
   * doesn't turn it on: the merchant still activates it.
   *
   * Checked where the plugin is activated, not in getPlugins: the
   * feature's own code already checks the plan (DeliveriesService
   * planAllows), so a company that drops below it keeps its setting and
   * simply can't use the feature until it's back on the plan.
   */
  planFeature?: PlanFeatureKey;
  /** Shown on the Plugins screen. */
  label: string;
  /**
   * The card's explanation, on the Plugins screen.
   *
   * A full paragraph, not a tagline: there is no second "Learn more"
   * page behind this card the way a marketplace listing has one, so
   * this is the only thing a merchant reads before deciding whether to
   * flip the switch. It has to say what the feature actually does,
   * concretely, not just name it.
   */
  description: string;
  /**
   * What a merchant sees when they cannot turn it off. Written to name
   * the thing at risk, not the rule — "3 unpaid payment links" tells
   * them what to go and do.
   */
  inUseReason: (count: number) => string;
  /** Every plugin starts off. Existing merchants are seeded from usage. */
  default: boolean;
  /**
   * How many things would break if this were turned off right now.
   *
   * The test is deliberately "would a CUSTOMER notice", not "has this
   * ever been used": a barcode on a shelf, points someone earned, a
   * payment URL already sent. Blog is the exception with no check at
   * all — posts are served from the storefront whether or not the
   * merchant can still see the editor here.
   */
  countInUse: (
    db: NodePgDatabase<typeof schema>,
    companyId: string,
  ) => Promise<number>;
  /**
   * The same count for one store, for a perStore plugin switched off at a
   * single store. Without it a store can always be switched off.
   */
  countInUseAtStore?: (
    db: NodePgDatabase<typeof schema>,
    companyId: string,
    storeId: string,
  ) => Promise<number>;
  /**
   * Also switched on and off store by store, on the plugin's page: a
   * company with two shops may want reviews on one and not the other.
   * Every store has it until switched off there (pluginStoresSettingKey).
   */
  perStore?: boolean;
  /**
   * A number each store picks, as Bought by's fewest buyers before the
   * line shows. legacyKey is the company-wide setting it replaced, read
   * for a store that hasn't picked one yet.
   */
  storeMinimum?: {
    options: readonly number[];
    default: number;
    legacyKey?: string;
  };
};

/** Shared shape for the count queries below. */
async function countRows(
  db: NodePgDatabase<typeof schema>,
  query: Promise<{ count: number }[]>,
): Promise<number> {
  const [row] = await query;
  return Number(row?.count ?? 0);
}

export const PLUGIN_REGISTRY: Record<PluginKey, PluginDefinition> = {
  barcodes: {
    key: 'barcodes',
    label: 'Barcodes',
    description:
      'Every new product variant gets its own scannable barcode, printable straight from its page. Scan one to pull up that variant, count what is on the shelf against what the system expects, or adjust a quantity in seconds. Built for anyone doing physical stock takes rather than typing numbers in by hand.',
    // Turning this on does not retroactively generate anything: products
    // created while it was off have no barcode. The existing bulk
    // generate (POST barcodes/bulk/store, skipExisting) is the catch-up,
    // and is deliberately left as the merchant's own action rather than
    // a side effect of the toggle — it renders and uploads a PNG per
    // variant, which is not something a settings write should do.
    default: false,
    inUseReason: (n) =>
      `${n} ${n === 1 ? 'product has' : 'products have'} a barcode. Scanning would stop working.`,
    countInUse: (db, companyId) =>
      countRows(
        db,
        db
          .select({ count: sql<number>`count(*)` })
          .from(schema.productVariants)
          .where(
            and(
              eq(schema.productVariants.companyId, companyId),
              isNotNull(schema.productVariants.barcode),
            ),
          ),
      ),
  },

  bundles: {
    key: 'bundles',
    label: 'Bundles',
    description:
      'Sell two or more of your products together as one listing — a gift set, a bedding set, a "buy the pair" offer. Shoppers pick a colour or size for each item (only the ones you offer), the price is a discount off what they pick or one fixed price for the set, and each item\'s stock moves when the bundle sells.',
    default: false,
    inUseReason: (n) =>
      `${n} ${n === 1 ? 'bundle is' : 'bundles are'} set up. They would stop being sellable.`,
    countInUse: (db, companyId) =>
      countRows(
        db,
        db
          .select({ count: sql<number>`count(*)` })
          .from(schema.products)
          .where(
            and(
              eq(schema.products.companyId, companyId),
              eq(schema.products.productType, 'bundle'),
              isNull(schema.products.deletedAt),
            ),
          ),
      ),
  },

  loyalty: {
    key: 'loyalty',
    label: 'Loyalty points',
    description:
      'Customers earn points on what they spend, and can redeem them for a discount on a later order — set your own rate for how much a point is worth. It runs itself once it is on: no codes to hand out, no manual tracking, just a running balance attached to each customer.',
    default: false,
    // Points are money a customer already earned. Turning the programme
    // off with balances outstanding takes something from them, which is
    // why this blocks on a non-zero balance rather than on any history.
    inUseReason: (n) =>
      `${n} ${n === 1 ? 'customer has' : 'customers have'} unspent points.`,
    countInUse: (db, companyId) =>
      countRows(
        db,
        db
          .select({ count: sql<number>`count(*)` })
          .from(schema.loyaltyBalances)
          .where(
            and(
              eq(schema.loyaltyBalances.companyId, companyId),
              gt(schema.loyaltyBalances.points, 0),
            ),
          ),
      ),
  },

  payment_links: {
    key: 'payment_links',
    label: 'Payment links',
    description:
      'Generate a one-off checkout link for a specific amount and send it directly to a customer — over WhatsApp, email, anywhere — without them browsing your storefront. Useful for a custom quote, a deposit, or anyone who wants to pay you but is not shopping in the usual sense.',
    default: false,
    // The strictest guard here, and the only one that clears itself: a
    // link is a live URL a customer may be about to open. Old paid or
    // expired links must not lock the merchant out forever, so this
    // counts only those still payable.
    inUseReason: (n) =>
      `${n} payment ${n === 1 ? 'link is' : 'links are'} still live. Anyone holding one could not pay.`,
    countInUse: (db, companyId) =>
      countRows(
        db,
        db
          .select({ count: sql<number>`count(*)` })
          .from(schema.paymentLinks)
          .where(
            and(
              eq(schema.paymentLinks.companyId, companyId),
              eq(schema.paymentLinks.status, 'active'),
              or(
                isNull(schema.paymentLinks.expiresAt),
                gt(schema.paymentLinks.expiresAt, new Date()),
              ),
              // A link with maxUses set is spent once usedCount reaches
              // it; one without is open-ended and always still payable.
              or(
                isNull(schema.paymentLinks.maxUses),
                sql`${schema.paymentLinks.usedCount} < ${schema.paymentLinks.maxUses}`,
              ),
            ),
          ),
      ),
  },

  campaigns: {
    key: 'campaigns',
    label: 'Email & SMS campaigns',
    description:
      'Write once, send to your whole customer list by email or SMS — a new arrival, a sale, a reminder you are open on a holiday. Schedule it ahead of time or send immediately, and see who opened it and who did not.',
    default: false,
    // Only work already in flight blocks this. A draft is not a promise
    // to anyone, and sent campaigns are history.
    inUseReason: (n) =>
      `${n} ${n === 1 ? 'campaign is' : 'campaigns are'} scheduled or sending.`,
    countInUse: (db, companyId) =>
      countRows(
        db,
        db
          .select({ count: sql<number>`count(*)` })
          .from(schema.campaigns)
          .where(
            and(
              eq(schema.campaigns.companyId, companyId),
              inArray(schema.campaigns.status, ['scheduled', 'sending']),
            ),
          ),
      ),
  },

  invoicing: {
    key: 'invoicing',
    label: 'Invoices',
    settingKey: 'billing.invoicing_enabled',
    alwaysOnForPlans: ['Enterprise'],
    description:
      'Every order gets a numbered, dated invoice document a customer can download or be emailed — the kind an accountant or a business customer expects — instead of the order simply being marked paid. Worth turning on the moment you start selling to other businesses, even occasionally.',
    default: false,
    // No count guard: existing invoices stay valid and reachable, and
    // turning this off only stops NEW orders creating invoice records.
    // Note Enterprise always has invoicing regardless of this setting
    // (see isInvoicingEnabled) — the toggle is only meaningful below
    // that tier, and the Features screen should say so.
    inUseReason: () => '',
    countInUse: async () => 0,
  },

  abandoned_carts: {
    key: 'abandoned_carts',
    label: 'Abandoned cart recovery',
    description:
      'When a signed-in customer adds something to their cart and leaves without paying, they get a reminder email a little while later, with what they left behind. You will also see the list of abandoned carts yourself, so you can see what almost sold and follow up in your own way if you want to.',
    // The only plugin that sends on its own. Everything else here is a
    // screen a merchant chooses to open; this one mails their customers
    // every half hour whether or not they ever asked for it, which is
    // not a default anyone should be opted into.
    default: false,
    // No guard: turning it off stops future sends and hides the list.
    // Carts already recorded stay recorded, and an email already sent
    // cannot be unsent, so there is nothing to protect.
    inUseReason: () => '',
    countInUse: async () => 0,
  },

  follow_ups: {
    key: 'follow_ups',
    label: 'Follow-ups',
    description:
      'A sales pipeline for businesses that sell through quotes. Every enquiry becomes a deal on a board, every open deal has a dated next step, and the team gets a reminder each morning of who to follow up. Deals move by themselves when a quote is sent or a deposit is paid, and a website enquiry opens one on its own.',
    requiresAddon: true,
    default: false,
    // No guard: turning it off hides the pipeline and stops reminders.
    // Deals are kept and come back when it is turned on again, and nothing
    // a customer sees depends on it.
    inUseReason: () => '',
    countInUse: async () => 0,
  },

  reviews: {
    key: 'reviews',
    label: 'Reviews',
    description:
      'Customers rate and review what they bought, and the reviews show on your product pages (and service pages, if you take bookings). Turn on review requests and each customer gets an email a couple of days after their order arrives or their appointment ends, with a link to review it: those reviews are marked Verified buyer and go up straight away. Anyone else can still write one on your site, but it waits for you to approve it.',
    // Off for new companies; the 0195 migration turned it on for every
    // company that already had a review, so none vanished from a site.
    default: false,
    perStore: true,
    // No guard: turning it off hides reviews from the site and stops
    // requests. The reviews are kept and come back when it is turned on.
    inUseReason: () => '',
    countInUse: async () => 0,
  },

  bought_by: {
    key: 'bought_by',
    label: 'Bought by',
    description:
      'Shows how many customers have bought a product on its page, such as "Bought by 120+ customers", beside its rating. The count is real: every customer who has paid for it, each counted once, rounded down. It only shows once a product reaches the minimum you choose, so a product two people have bought never looks unpopular.',
    default: false,
    perStore: true,
    storeMinimum: {
      options: [10, 25, 50, 100],
      default: 10,
      legacyKey: 'bought_by.min_buyers',
    },
    // No guard: turning it off just hides the line.
    inUseReason: () => '',
    countInUse: async () => 0,
  },

  deliveries: {
    key: 'deliveries',
    label: 'Deliveries',
    description:
      "For stores with their own riders. Each order going to an address becomes a delivery: your Logistics Officers are told when it needs delivering, riders take it out, and they mark it delivered with a tap, a photo or the customer's code. The customer is emailed when it's on its way and when it arrives. Choose the stores that deliver, and how each one's riders confirm a delivery.",
    // Off for new companies. deliveries-plugin-seed.sql turned it on for
    // every company that already had a delivery, so no rider lost the page.
    default: false,
    perStore: true,
    planFeature: 'deliveries',
    // Guarded: a delivery that's waiting, packed or out with a rider has
    // a rider and a customer expecting it. Finish or cancel those first.
    inUseReason: (n) =>
      `${n} ${n === 1 ? 'delivery is' : 'deliveries are'} still open. Mark ${n === 1 ? 'it' : 'them'} delivered or cancel ${n === 1 ? 'it' : 'them'} first.`,
    countInUse: (db, companyId) =>
      countRows(
        db,
        db
          .select({ count: sql<number>`count(*)` })
          .from(schema.orderDeliveries)
          .where(
            and(
              eq(schema.orderDeliveries.companyId, companyId),
              inArray(schema.orderDeliveries.status, [
                'waiting',
                'ready',
                'out',
              ]),
            ),
          ),
      ),
    countInUseAtStore: (db, companyId, storeId) =>
      countRows(
        db,
        db
          .select({ count: sql<number>`count(*)` })
          .from(schema.orderDeliveries)
          .where(
            and(
              eq(schema.orderDeliveries.companyId, companyId),
              eq(schema.orderDeliveries.storeId, storeId),
              inArray(schema.orderDeliveries.status, [
                'waiting',
                'ready',
                'out',
              ]),
            ),
          ),
      ),
  },

  blog: {
    key: 'blog',
    label: 'Blog',
    description:
      'A simple editor for writing posts that appear on a blog page on your storefront — a launch announcement, a how-to, a behind-the-scenes story. Good for search visibility and for customers who want more than a product grid, without needing a separate website.',
    default: false,
    // No guard: published posts are served from the storefront whether
    // or not the merchant can still reach the editor, so turning this
    // off hides a tool rather than breaking anything a reader sees.
    inUseReason: () => '',
    countInUse: async () => 0,
  },
};

export const PLUGIN_KEYS = Object.keys(PLUGIN_REGISTRY) as PluginKey[];

/**
 * Where a perStore plugin keeps its per-store choices: one setting,
 * `{ [storeId]: { enabled?, minimum? } }`. Under plugins.*, so the generic
 * settings endpoint can't write it.
 */
export function pluginStoresSettingKey(key: PluginKey): string {
  return `plugins.${key}.stores`;
}

/** The `company_settings.key` a plugin's state is stored under. */
export function pluginSettingKey(key: PluginKey): string {
  return PLUGIN_REGISTRY[key].settingKey ?? `plugins.${key}`;
}

export function isPluginKey(value: string): value is PluginKey {
  return value in PLUGIN_REGISTRY;
}

/**
 * The plugins every version of the mobile app can show. 1.1.1's Plugins
 * screen looks each one up in its own list
 * (app/features/settings/plugins/config/plugin-display.ts) and crashes on
 * a key it doesn't know. 2.0.x skips unknown keys on that screen, but
 * still counts every plugin that's off for the badge on its Plugins row,
 * so a plugin it can't list makes the badge promise something that isn't
 * there.
 */
const MOBILE_APP_PLUGIN_KEYS: ReadonlySet<PluginKey> = new Set([
  'barcodes',
  'bundles',
  'loyalty',
  'payment_links',
  'campaigns',
  'blog',
  'invoicing',
  'abandoned_carts',
]);

/**
 * The first app version (X-App-Version) that can show each newer plugin.
 * A plugin in neither list never reaches the app: Follow-ups, Reviews,
 * Bought by and Deliveries are web-only for now, and so is any plugin added later until
 * an app release supports it. Then put that release's version here, e.g.
 * `reviews: '2.1.0'`.
 */
const APP_PLUGIN_FROM: Partial<Record<PluginKey, string>> = {};

/** Whether the client asking can show this plugin. The admin shows all. */
export function clientCanShowPlugin(
  key: PluginKey,
  userAgent: string | undefined,
): boolean {
  if (isBrowser(userAgent) || MOBILE_APP_PLUGIN_KEYS.has(key)) return true;
  const from = APP_PLUGIN_FROM[key];
  return !!from && appVersionAtLeast(from);
}

/**
 * The plugins to list for a request: every one for the admin, and for the
 * app only the ones its version can show (clientCanShowPlugin).
 */
export function pluginsForClient<T extends { key: PluginKey }>(
  rows: T[],
  userAgent: string | undefined,
): T[] {
  return rows.filter((row) => clientCanShowPlugin(row.key, userAgent));
}

/** The same for the sidebar's on/off map (GET /nav). */
export function pluginMapForClient(
  plugins: Record<PluginKey, boolean>,
  userAgent: string | undefined,
): Partial<Record<PluginKey, boolean>> {
  return Object.fromEntries(
    Object.entries(plugins).filter(([key]) =>
      clientCanShowPlugin(key as PluginKey, userAgent),
    ),
  );
}
