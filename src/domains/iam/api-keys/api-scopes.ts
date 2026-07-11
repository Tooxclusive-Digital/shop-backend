/**
 * Catalog of scopes grantable to external API keys.
 *
 * Deliberately narrow: payments, invoices, and delivery-fee calculation are
 * NOT grantable scopes — external consumers read payment/delivery status as
 * fields on the order resource instead.
 */
export const API_SCOPES = [
  'products:read',
  'inventory:read',
  'customers:read',
  'customers:write',
  'orders:read',
] as const;

export type ApiScope = (typeof API_SCOPES)[number];

export function isApiScope(value: string): value is ApiScope {
  return (API_SCOPES as readonly string[]).includes(value);
}
