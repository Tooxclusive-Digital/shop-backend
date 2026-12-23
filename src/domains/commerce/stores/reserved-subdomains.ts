/**
 * Store addresses on SalesCenta's own domain (shop.salescenta.com) that a
 * store can't claim. The domain has a wildcard, so any free name serves a
 * store at once — but these names have their own DNS records (which win
 * over the wildcard) or would pass for SalesCenta's, so a store claiming
 * one would never load, or would confuse customers.
 */
export const STORE_ROOT_DOMAIN = 'salescenta.com';

export const RESERVED_SUBDOMAINS: ReadonlySet<string> = new Set([
  // SalesCenta's own apps and services
  'app',
  'api',
  'admin',
  'support',
  'www',
  'demo',
  'dashboard',
  'platform',
  'pos',
  'landing',
  'internal',
  'status',
  'help',
  'docs',
  'blog',
  'cdn',
  'static',
  'assets',
  'media',
  'files',
  'images',
  'auth',
  'login',
  'signup',
  'account',
  'accounts',
  'billing',
  'pay',
  'checkout',
  'salescenta',
  // Environments
  'dev',
  'staging',
  'test',
  'beta',
  'preview',
  // Mail and DNS
  'mail',
  'email',
  'smtp',
  'imap',
  'pop',
  'webmail',
  'mx',
  'ns1',
  'ns2',
  'ftp',
  'autodiscover',
  // Generic names that read as SalesCenta's, not a merchant's
  'shop',
  'store',
  'm',
  'mobile',
]);

/**
 * Reserved names SalesCenta's own demo company may still use, for the shop
 * it shows people. They stay taken for everyone else.
 */
const DEMO_COMPANY_SUBDOMAINS: ReadonlySet<string> = new Set(['demo']);

const cleanHost = (host: string) =>
  host.toLowerCase().trim().replace(/\.$/, '');

/** True for a reserved address the demo company may use. */
export function isDemoCompanyDomain(host: string): boolean {
  const h = cleanHost(host);
  if (!h.endsWith(`.${STORE_ROOT_DOMAIN}`)) return false;
  return DEMO_COMPANY_SUBDOMAINS.has(
    h.slice(0, -(STORE_ROOT_DOMAIN.length + 1)),
  );
}

/**
 * True when `host` is on SalesCenta's domain and not a store's to take: a
 * reserved name, the root itself, or more than one level deep (the
 * wildcard only covers one level, so a.b.salescenta.com never loads).
 * Custom domains (shop.example.com) are never reserved.
 */
export function isReservedDomain(host: string): boolean {
  const h = cleanHost(host);
  if (h === STORE_ROOT_DOMAIN) return true;
  if (!h.endsWith(`.${STORE_ROOT_DOMAIN}`)) return false;
  const label = h.slice(0, -(STORE_ROOT_DOMAIN.length + 1));
  return label.includes('.') || RESERVED_SUBDOMAINS.has(label);
}

export function reservedDomainMessage(domains: string[]): string {
  return domains.length === 1
    ? `"${domains[0]}" isn't available. Please choose another name.`
    : `These addresses aren't available: ${domains.join(', ')}. Please choose other names.`;
}
