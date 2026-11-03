import { and, eq, isNull } from 'drizzle-orm';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { storeDomains, stores } from 'src/infrastructure/drizzle/schema';

/**
 * The hostnames merchants have given their stores (store_domains), so a
 * custom domain like lsahome.co passes CORS as soon as it is saved, rather
 * than once someone adds it to EXTRA_ALLOWED_ORIGINS and redeploys.
 *
 * Held in memory because the CORS check runs on every request, preflights
 * included, and has to answer synchronously. StoreDomainHostsService loads
 * it at boot and every minute after; saving a store's domains refreshes it
 * straight away on the instance that saved them.
 *
 * Trusting a domain a merchant typed in is safe only because the API takes
 * no ambient credentials: auth is a bearer token in a header, which another
 * site can't attach on a visitor's behalf. Don't bring back cookie auth
 * while this is in place.
 */
let hosts = new Set<string>();

/** "https://WWW.Shop.com:443/" -> "shop.com"; null when there's no host. */
export function normalizeStoreDomain(domain: string): string | null {
  const host = domain
    .trim()
    .toLowerCase()
    .replace(/^[a-z]+:\/\//, '')
    .split(/[/?#]/)[0]
    .replace(/:\d+$/, '')
    .replace(/\.$/, '')
    .replace(/^www\./, '');
  return host.includes('.') ? host : null;
}

/** A store's domain with or without "www." — DNS usually serves both. */
export function setStoreDomainHosts(domains: string[]) {
  const next = new Set<string>();
  for (const d of domains) {
    const host = normalizeStoreDomain(d);
    if (!host) continue;
    next.add(host);
    next.add(`www.${host}`);
  }
  hosts = next;
}

export function isStoreDomainHost(hostname: string): boolean {
  return hosts.has(hostname.toLowerCase());
}

export async function refreshStoreDomainHosts(database: db) {
  const rows = await database
    .select({ domain: storeDomains.domain })
    .from(storeDomains)
    .innerJoin(stores, eq(stores.id, storeDomains.storeId))
    .where(and(isNull(storeDomains.deletedAt), isNull(stores.deletedAt)))
    .execute();
  setStoreDomainHosts(rows.map((r) => r.domain));
}
