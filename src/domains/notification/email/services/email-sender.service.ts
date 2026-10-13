import { Injectable } from '@nestjs/common';
import { StoresService } from 'src/domains/commerce/stores/stores.service';

/** Platform fallback — used when a store has no verified custom domain. */
const PLATFORM_DOMAIN = 'salescenta.com';

/**
 * Domains that are ours, not a merchant's. A store whose primary domain is
 * one of these (or a subdomain of one) is not a "custom domain" store, so
 * its mail must go out on the platform sender rather than a made-up
 * merchant address.
 */
const PLATFORM_DOMAINS = [PLATFORM_DOMAIN, 'salescenta.dev', 'vercel.app'];

function isPlatformDomain(host: string): boolean {
  return PLATFORM_DOMAINS.some((d) => host === d || host.endsWith(`.${d}`));
}

/**
 * Strips protocol, port, path and any leading "www." so a stored domain
 * like "https://www.emiliaduncan.co.uk/" resolves to "emiliaduncan.co.uk".
 * The store_domains table nominally holds a bare host, but it's
 * merchant-entered so it can't be trusted to be clean.
 */
function normalizeHost(raw: string): string | null {
  const host = raw
    .trim()
    .toLowerCase()
    .replace(/^[a-z]+:\/\//, '')
    .split('/')[0]
    .split(':')[0]
    .replace(/^www\./, '');

  // Must look like a domain: at least one dot, no spaces, no wildcards.
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(host)) return null;
  return host;
}

/**
 * Quotes a display name for a From header. A raw comma or quote in a store
 * name would otherwise split the header into extra addresses.
 */
export function formatFrom(
  displayName: string | null,
  address: string,
): string {
  if (!displayName?.trim()) return address;
  const safe = displayName.replace(/["\\]/g, '').trim();
  return `"${safe}" <${address}>`;
}

/** SalesCenta's own mail: sign-in, billing, alerts to a store's team. */
export const PLATFORM_FROM = formatFrom(
  'SalesCenta',
  `hello@${PLATFORM_DOMAIN}`,
);

/** Mail a store sends its customers, on the platform address. */
export function storeFrom(storeName: string | null | undefined): string {
  return formatFrom(
    storeName?.trim() || 'SalesCenta',
    `hello@${PLATFORM_DOMAIN}`,
  );
}

/**
 * Resolves the From address for transactional mail on a per-store basis.
 *
 * Merchants on a custom domain (registered and verified in Resend) should
 * send as themselves — booking@emiliaduncan.co.uk, not
 * hello@salescenta.com — so the mail matches the brand the guest just
 * booked with and doesn't look like a third party.
 *
 * Resend allows any From on a verified domain, so this needs no per-store
 * API key: look up the store's primary domain and build the address.
 *
 * IMPORTANT: the domain must actually be verified in Resend or the send is
 * rejected. Verification is not tracked in store_domains, so this resolver
 * is optimistic — it returns `isCustomDomain` and a `fallback` address, and
 * callers must retry on `fallback` when a send fails (see
 * BookingConfirmedNotificationService for the pattern).
 */
@Injectable()
export class EmailSenderService {
  constructor(private readonly stores: StoresService) {}

  /**
   * @param localPart mailbox to send as, e.g. "booking" or "orders".
   */
  async resolveFrom(
    companyId: string,
    storeId: string | null | undefined,
    localPart: string,
    displayName?: string | null,
  ): Promise<{ from: string; isCustomDomain: boolean; fallback: string }> {
    // Keeps the same mailbox on the platform domain (booking@salescenta.com
    // rather than noreply@) so the address still reflects what the mail is
    // about, whichever domain it goes out on.
    const fallback = formatFrom(
      displayName ?? null,
      `${localPart}@${PLATFORM_DOMAIN}`,
    );

    if (!storeId) return { from: fallback, isCustomDomain: false, fallback };

    const host = await this.resolvePrimaryHost(companyId, storeId);

    if (!host || isPlatformDomain(host)) {
      return { from: fallback, isCustomDomain: false, fallback };
    }

    return {
      from: formatFrom(displayName ?? null, `${localPart}@${host}`),
      isCustomDomain: true,
      fallback,
    };
  }

  /**
   * Base URL for links in mail, e.g. "https://emiliaduncan.co.uk".
   *
   * Deliberately more permissive than resolvePrimaryHost: that one gates a
   * From address, which needs a real public domain, whereas a link only
   * needs to be reachable. So this keeps the port and accepts hosts without
   * a TLD (http://localhost:4000 in dev), which the strict normaliser
   * rejects — otherwise every dev/staging email silently drops its links.
   */
  async resolveStoreBaseUrl(
    companyId: string,
    storeId: string,
  ): Promise<string | null> {
    let domains: {
      domain: string;
      isPrimary: boolean;
      deletedAt?: Date | null;
    }[];

    try {
      domains = (await this.stores.getStoreDomains(companyId, storeId)) as any;
    } catch {
      return null;
    }

    const live = (domains ?? []).filter((d) => !d.deletedAt && d.domain);
    if (!live.length) return null;

    const chosen = live.find((d) => d.isPrimary) ?? live[0];
    const raw = chosen.domain.trim();
    if (!raw) return null;

    // Respect an explicit scheme if the merchant stored one; otherwise
    // assume https, except for local hosts which won't have a certificate.
    if (/^[a-z]+:\/\//i.test(raw)) return raw.replace(/\/+$/, '');

    const hostAndPort = raw.replace(/\/+$/, '').split('/')[0];
    const isLocal = /^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(hostAndPort);
    return `${isLocal ? 'http' : 'https'}://${hostAndPort}`;
  }

  /** Primary custom host for a store, or null when it has none. */
  async resolvePrimaryHost(
    companyId: string,
    storeId: string,
  ): Promise<string | null> {
    let domains: {
      domain: string;
      isPrimary: boolean;
      deletedAt?: Date | null;
    }[];

    try {
      // Reuses StoresService's versioned cache — no extra invalidation to
      // wire, since domain writes already bump it.
      domains = (await this.stores.getStoreDomains(companyId, storeId)) as any;
    } catch {
      return null;
    }

    const live = (domains ?? []).filter((d) => !d.deletedAt && d.domain);
    if (!live.length) return null;

    const chosen = live.find((d) => d.isPrimary) ?? live[0];
    return normalizeHost(chosen.domain);
  }
}
