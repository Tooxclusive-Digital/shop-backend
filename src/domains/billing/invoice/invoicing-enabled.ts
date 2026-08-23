import { isEnterprisePlan } from 'src/domains/subscriptions/plan-tier';

export const INVOICING_ENABLED_SETTING_KEY = 'billing.invoicing_enabled';

/**
 * Single source of truth for "should an invoice record be created for
 * this company's orders" — Enterprise always gets real invoicing (it's a
 * major module for existing Enterprise clients, unconditional). Every
 * other tier defaults to off (record-payment only, no invoice noise) and
 * opts in per-company via the `billing.invoicing_enabled` company
 * setting, e.g. for a merchant who wants to email proper invoices to
 * clients even without Enterprise-scale operations.
 */
export function isInvoicingEnabled(
  planName: string | null | undefined,
  invoicingSetting: unknown,
): boolean {
  if (isEnterprisePlan(planName)) return true;
  return invoicingSetting === true;
}
