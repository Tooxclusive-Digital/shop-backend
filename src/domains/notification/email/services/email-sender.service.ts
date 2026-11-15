import { Injectable } from '@nestjs/common';
import { DemoPolicyService } from 'src/domains/demo/demo-policy.service';
import { DEMO_SENDER_DOMAIN } from '../resend.provider';
import { Resend } from 'resend';
import { StoresService } from 'src/domains/commerce/stores/stores.service';

/** Our own sending domain: all mail, unless the store's is verified. */
const PLATFORM_DOMAIN = 'salescenta.com';

/**
 * Store domains verified in SalesCenta's Resend account, so their mail can
 * go out as the store itself (booking@emiliaduncan.co.uk). Stores don't
 * send from their own domains as a rule: each one costs a Resend domain
 * slot and DNS work, and replies reach the store through Reply-To anyway.
 * A domain is added here only after it is verified in Resend.
 */
const VERIFIED_SENDING_DOMAINS = ['emiliaduncan.co.uk'];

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

export type ResolvedFrom = {
  from: string;
  isCustomDomain: boolean;
  fallback: string;
};

type SendPayload = Parameters<Resend['emails']['send']>[0];

/**
 * Sends a store's mail from the address resolveFrom picked. Resend refuses a
 * From on a domain that has lost its verification (in the response, not by
 * throwing), so a send from the store's own domain is retried once on
 * salescenta.com. A salescenta.com send is returned as Resend answered.
 */
export async function sendAsStore(
  resend: Resend,
  sender: ResolvedFrom,
  payload: Omit<SendPayload, 'from'>,
) {
  const send = (from: string) =>
    resend.emails.send({ ...payload, from } as SendPayload);

  if (!sender.isCustomDomain) return send(sender.from);

  try {
    const res = await send(sender.from);
    if (!res.error) return res;
    throw new Error(res.error.message ?? 'Resend error');
  } catch (error: any) {
    console.error(
      `Send from "${sender.from}" failed (${error?.message}); retrying as ${sender.fallback}`,
    );
    return send(sender.fallback);
  }
}

/**
 * Resolves the From address for transactional mail on a per-store basis.
 *
 * A store whose primary domain is in VERIFIED_SENDING_DOMAINS sends as
 * itself (booking@emiliaduncan.co.uk); every other store sends from the
 * same mailbox on salescenta.com under its own name.
 *
 * Resend rejects a From on a domain that has lost its verification, so a
 * custom-domain result also carries `fallback`, and callers retry on it
 * when a send fails (see BookingConfirmedNotificationService).
 */
@Injectable()
export class EmailSenderService {
  constructor(
    private readonly stores: StoresService,
    private readonly demo: DemoPolicyService,
  ) {}

  /**
   * @param localPart mailbox to send as, e.g. "booking" or "orders".
   */
  async resolveFrom(
    companyId: string | null | undefined,
    storeId: string | null | undefined,
    localPart: string,
    displayName?: string | null,
  ): Promise<ResolvedFrom> {
    // Keeps the same mailbox on the platform domain (booking@salescenta.com
    // rather than noreply@) so the address still reflects what the mail is
    // about, whichever domain it goes out on.
    const fallback = formatFrom(
      displayName ?? null,
      `${localPart}@${PLATFORM_DOMAIN}`,
    );

    if (!companyId || !storeId) {
      return { from: fallback, isCustomDomain: false, fallback };
    }

    // The public demo's store sends nothing: a .invalid From, which
    // ResendProvider drops (and Resend itself would refuse). Covers mail
    // sent from background jobs, outside any demo request.
    if (await this.demo.isPublicDemo(companyId)) {
      const none = formatFrom(
        displayName ?? null,
        `${localPart}@${DEMO_SENDER_DOMAIN}`,
      );
      return { from: none, isCustomDomain: false, fallback: none };
    }

    const host = await this.resolvePrimaryHost(companyId, storeId);

    if (!host || !VERIFIED_SENDING_DOMAINS.includes(host)) {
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
