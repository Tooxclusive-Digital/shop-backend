import { Injectable, Logger } from '@nestjs/common';
import { ResendProvider } from '../resend.provider';

/** Our own sending domain: always verified, whatever Resend's list says. */
export const PLATFORM_SENDING_DOMAIN = 'salescenta.com';

/** How long Resend's list of verified domains is trusted before asking again. */
const TTL_MS = 10 * 60 * 1000;

/** After Resend fails to answer, how long before asking again. */
const RETRY_MS = 60 * 1000;

type ResendDomain = {
  name?: string;
  status?: string;
  capabilities?: { sending?: string };
};

/**
 * The domain part of an email address, lower-cased, or null if there isn't
 * one. "LSA Home <Hello@LSAHome.co>" and "hello@lsahome.co" both give
 * "lsahome.co".
 */
export function emailDomain(address: string | null | undefined): string | null {
  const match = /@([^>\s@]+)>?\s*$/.exec(address?.trim() ?? '');
  return match ? match[1].toLowerCase().replace(/\.$/, '') : null;
}

/**
 * Pulls the verified, sending-enabled domain names out of Resend's
 * domains.list answer. The SDK nests the list one level deeper than the
 * HTTP API ({ data: { data: [...] } }), so both shapes are read.
 */
export function verifiedDomainNames(answer: unknown): Set<string> {
  const outer = (answer as { data?: unknown })?.data;
  const list: ResendDomain[] = Array.isArray(outer)
    ? outer
    : Array.isArray((outer as { data?: unknown })?.data)
      ? ((outer as { data: ResendDomain[] }).data ?? [])
      : [];
  const names = new Set<string>();
  for (const d of list) {
    if (!d?.name || d.status !== 'verified') continue;
    if (d.capabilities?.sending && d.capabilities.sending !== 'enabled') {
      continue;
    }
    names.add(d.name.toLowerCase());
  }
  return names;
}

/**
 * Which domains SalesCenta can send mail as: salescenta.com, plus every
 * domain verified for sending in our Resend account. Verifying a store's
 * domain in Resend is all it takes for its mail to go out as the store;
 * nothing in the code lists them.
 *
 * Resend's list is cached for ten minutes. If Resend can't be reached, the
 * last list it gave is kept; with none yet, only salescenta.com counts, so
 * mail falls back to our domain rather than being refused.
 */
@Injectable()
export class SendingDomainsService {
  private readonly logger = new Logger(SendingDomainsService.name);
  private cached: { names: Set<string>; at: number } | null = null;
  private inFlight: Promise<Set<string>> | null = null;

  constructor(private readonly resend: ResendProvider) {}

  async isVerified(domain: string | null | undefined): Promise<boolean> {
    const host = domain?.trim().toLowerCase().replace(/\.$/, '');
    if (!host) return false;
    if (host === PLATFORM_SENDING_DOMAIN) return true;
    const names = await this.verifiedDomains();
    return names.has(host);
  }

  /** Whether mail can go out from this address as it stands. */
  async canSendFrom(address: string | null | undefined): Promise<boolean> {
    return this.isVerified(emailDomain(address));
  }

  private async verifiedDomains(): Promise<Set<string>> {
    if (this.cached && Date.now() - this.cached.at < TTL_MS) {
      return this.cached.names;
    }
    if (!this.inFlight) {
      this.inFlight = this.load().finally(() => {
        this.inFlight = null;
      });
    }
    return this.inFlight;
  }

  private async load(): Promise<Set<string>> {
    try {
      const answer = await this.resend.client.domains.list();
      if ((answer as { error?: unknown })?.error) {
        throw new Error(
          (answer as { error: { message?: string } }).error.message ??
            'Resend error',
        );
      }
      const names = verifiedDomainNames(answer);
      this.cached = { names, at: Date.now() };
      return names;
    } catch (error) {
      this.logger.warn(
        `Couldn't read verified domains from Resend (${(error as Error)?.message}); ${
          this.cached ? 'keeping the last list' : 'only salescenta.com counts'
        }`,
      );
      // Ask again in a minute, not on every email in the meantime.
      const names = this.cached?.names ?? new Set<string>();
      this.cached = { names, at: Date.now() - TTL_MS + RETRY_MS };
      return names;
    }
  }
}
