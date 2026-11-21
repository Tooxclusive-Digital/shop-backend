import { runnableReportsFor } from './assistant-reports';
import {
  ACTION_TOOL_NAMES,
  ACTION_TOOL_PERMISSIONS,
} from '../actions/action.types';
import { RECORD_TOOL_PERMISSIONS } from './assistant-records.service';

/**
 * Zuri is open to every role, so each tool asks for the same permission as
 * the page showing that data. Without this, anyone could ask Zuri for the
 * figures their role hides: the tools read the whole company.
 *
 * null means anyone. A tool that isn't listed is refused, so adding one
 * can't open up data by accident.
 */
const TOOL_PERMISSIONS: Record<string, string | null> = {
  // Help (run in shop-ai, with the guides), and copy that's only ever a
  // suggestion
  get_how_to_guide: null,
  generate_product_copy: 'products.read',
  generate_seo_content: 'products.read',

  // Sales figures
  get_store_overview: 'analytics.read',
  get_sales_summary: 'analytics.read',
  get_fulfillment_stats: 'analytics.read',
  get_top_customers: 'analytics.read',
  get_new_vs_returning_customers: 'analytics.read',
  get_orders_by_channel: 'analytics.read',

  // Records people can already open
  get_recent_orders: 'orders.read',
  get_abandoned_carts: 'orders.read',
  get_recent_payments: 'billing.payments.read',
  get_invoices: 'billing.invoices.read',
  get_invoice_status_summary: 'billing.invoices.read',
  get_billing_summary: 'subscription.read',
  get_products: 'products.read',
  get_product_status_counts: 'products.read',
  get_low_stock_items: 'inventory.read',
  get_stock_by_sku: 'inventory.read',
  get_inventory_transfers: 'inventory.transfers.read',
  get_loyalty_summary: 'loyalty.read',
  get_campaign_performance: 'campaigns.read',
  get_discount_codes: 'discounts.read',
  get_shipping_options: 'shipping.zones.read',
  get_tax_rates: 'billing.taxes.read',
  get_customer_store_credit: 'customers.read',

  // The business itself, with the same permissions as its settings pages
  get_business_profile: 'settings.read',
  get_locations: 'locations.read',
  get_team_members: 'users.read',

  // Checked per report, like the Reports page: see canUseTool.
  run_report: null,

  // Orders, customers, bookings, quotes and the rest, each with its page's
  // permission (assistant-records.service.ts).
  ...RECORD_TOOL_PERMISSIONS,
};

/**
 * Every tool the backend runs for the assistant, by name. How the model
 * reads them (descriptions and parameters) is shop-ai's, in
 * src/domains/assistant/assistant.tools.ts there: a turn sends only which
 * tools this person may use (Tyler, 2026-11-18).
 */
export const ASSISTANT_TOOL_NAMES: readonly string[] =
  Object.keys(TOOL_PERMISSIONS);

export function canUseTool(name: string, permissions: string[]) {
  // Changes need every permission their page's endpoint needs.
  const forAction = ACTION_TOOL_PERMISSIONS[name];
  if (forAction) return forAction.every((p) => permissions.includes(p));
  // Offered to anyone who may run at least one report; which ones is
  // checked again for each run (AssistantToolsService).
  if (name === 'run_report') {
    return runnableReportsFor(permissions).length > 0;
  }
  const required = TOOL_PERMISSIONS[name];
  if (required === undefined) return false;
  return required === null || permissions.includes(required);
}

/**
 * The tools this person may use, for shop-ai to offer: the reading tools
 * (ASSISTANT_TOOL_NAMES, which "limited" is measured against), then the
 * changes their role can make.
 */
export function allowedToolsFor(permissions: string[]): string[] {
  return [...ASSISTANT_TOOL_NAMES, ...ACTION_TOOL_NAMES].filter((name) =>
    canUseTool(name, permissions),
  );
}

export { ACTION_TOOL_NAMES };
