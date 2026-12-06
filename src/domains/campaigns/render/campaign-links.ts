/**
 * Links in a campaign email.
 *
 * Links to the store's own website carry the campaign in UTM tags, so a
 * visit (and later an order) can be traced to the email it came from.
 * Links anywhere else (Instagram, WhatsApp) are left as they are.
 */

export type LinkContext = {
  /** The store's domains, lowercased, without www. */
  storeHosts: Set<string>;
  /** Null in the builder's preview: nothing to tag yet. */
  campaignId: string | null;
};

const bareHost = (host: string) => host.toLowerCase().replace(/^www\./, '');

/** A store domain as saved ("lsahome.co", "https://shop.example.com/") to a host. */
export function hostOfDomain(domain: string): string | null {
  const trimmed = domain.trim();
  if (!trimmed) return null;
  try {
    const url = new URL(
      /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`,
    );
    return bareHost(url.hostname);
  } catch {
    return null;
  }
}

/**
 * A link as it goes into the email: given a scheme if it has none, and
 * tagged when it points at the store. Returns '' for anything that isn't a
 * web, mail or phone link, so a bad link renders as no link rather than a
 * broken one.
 */
export function campaignLink(raw: string, ctx: LinkContext): string {
  const href = (raw ?? '').trim();
  if (!href) return '';
  if (/^(mailto|tel):/i.test(href)) return href;
  // Kept for the send step to fill in.
  if (href === '{{unsubscribeUrl}}') return href;

  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(href) ? href : `https://${href}`);
  } catch {
    return '';
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return '';

  if (ctx.campaignId && ctx.storeHosts.has(bareHost(url.hostname))) {
    // Never over the merchant's own tags.
    if (!url.searchParams.has('utm_source')) {
      url.searchParams.set('utm_source', 'salescenta');
      url.searchParams.set('utm_medium', 'email');
      url.searchParams.set('utm_campaign', ctx.campaignId);
    }
  }

  return url.toString();
}
