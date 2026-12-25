/**
 * Where a website visit came from, as the name the dashboard shows.
 *
 * The page that sent the visitor (the referrer) is only half of it: apps
 * such as WhatsApp send none, so a paid ad there looked like someone typing
 * the address. The link itself often says: ads, email campaigns and
 * merchants' own links carry tags (utm_source, utm_medium) and ad networks
 * add click IDs. So the link is read first, then the referrer.
 */

const DIRECT = 'Direct';

/** A place visits come from, by the tags links use and by its addresses. */
const PLACES: { name: string; tags: string[]; hosts: RegExp }[] = [
  // Before Google: mail.google.com is email.
  {
    name: 'Email',
    tags: ['salescenta', 'email', 'e-mail', 'newsletter', 'mailchimp'],
    hosts:
      /^(mail\.google\.com|com\.google\.android\.gm|mail\.yahoo\.com|outlook\.(live|office|office365)\.com|mail\.aol\.com)$/,
  },
  // Before Google: gemini.google.com is an assistant, not the search.
  { name: 'Gemini', tags: ['gemini'], hosts: /^gemini\.google\.com$/ },
  {
    name: 'ChatGPT',
    tags: ['chatgpt', 'openai'],
    hosts: /(^|\.)(chatgpt\.com|chat\.openai\.com)$/,
  },
  {
    name: 'Perplexity',
    tags: ['perplexity'],
    hosts: /(^|\.)perplexity\.ai$/,
  },
  {
    name: 'WhatsApp',
    tags: ['wa', 'whatsapp'],
    // wl.co is WhatsApp's own link shortener (l.wl.co).
    hosts:
      /(^|\.)(whatsapp\.com|whatsapp\.net|wa\.me|wl\.co)$|^com\.whatsapp(\.w4b)?$/,
  },
  {
    name: 'Instagram',
    tags: ['ig', 'instagram'],
    hosts: /(^|\.)instagram\.com$|^com\.instagram\.android$/,
  },
  // Messenger and Meta's Audience Network are bought and reported with
  // Facebook, so they share its name.
  {
    name: 'Facebook',
    tags: ['fb', 'facebook', 'meta', 'msg', 'messenger', 'an'],
    hosts:
      /(^|\.)(facebook\.com|fb\.com|fb\.me|messenger\.com)$|^com\.facebook\.(katana|lite|orca)$/,
  },
  {
    name: 'Threads',
    tags: ['th', 'threads'],
    hosts: /(^|\.)threads\.(net|com)$/,
  },
  {
    name: 'TikTok',
    tags: ['tt', 'tiktok'],
    hosts: /(^|\.)tiktok\.com$|^com\.zhiliaoapp\.musically$/,
  },
  {
    name: 'X (Twitter)',
    tags: ['x', 'twitter'],
    hosts: /(^|\.)(twitter\.com|x\.com|t\.co)$|^com\.twitter\.android$/,
  },
  {
    name: 'YouTube',
    tags: ['yt', 'youtube'],
    hosts: /(^|\.)(youtube\.com|youtu\.be)$/,
  },
  {
    name: 'Telegram',
    tags: ['tg', 'telegram'],
    hosts: /(^|\.)(t\.me|telegram\.org)$|^org\.telegram\.messenger$/,
  },
  {
    name: 'Snapchat',
    tags: ['snapchat'],
    hosts: /(^|\.)snapchat\.com$/,
  },
  {
    name: 'LinkedIn',
    tags: ['linkedin'],
    hosts: /(^|\.)(linkedin\.com|lnkd\.in)$/,
  },
  {
    name: 'Pinterest',
    tags: ['pinterest'],
    hosts: /(^|\.)(pinterest\.[a-z.]{2,6}|pin\.it)$/,
  },
  {
    name: 'Google',
    tags: ['google'],
    hosts:
      /(^|\.)google\.[a-z]{2,3}(\.[a-z]{2})?$|^com\.google\.android\.googlequicksearchbox$/,
  },
  {
    name: 'Other search',
    tags: ['bing', 'yahoo', 'duckduckgo'],
    hosts:
      /(^|\.)(bing\.com|duckduckgo\.com|ecosia\.org|search\.brave\.com|yandex\.[a-z.]{2,6}|yahoo\.[a-z.]{2,6}|baidu\.com)$/,
  },
];

/**
 * Pages a shopper passes through on the way back to the shop: paying, or
 * signing in. They didn't send the visit.
 */
const PASSED_THROUGH =
  /(^|\.)(paystack\.(com|co)|stripe\.com|flutterwave\.com|monnify\.com|paypal\.com|accounts\.google\.com|appleid\.apple\.com)$/;

/** utm_medium says a link was paid for: "paid", "paid_social", "cpc"... */
const PAID =
  /(^|[^a-z])(paid[a-z]*|cpc|ppc|cpm|cpv|ads?|display|retargeting|remarketing)([^a-z]|$)/;

/** Google Ads marks every ad click with one of these. */
const GOOGLE_AD = ['gclid', 'gbraid', 'wbraid', 'gad_source', 'gad_campaignid'];

/** What a merchant may call their own source: words, not a payload. */
const OWN_NAME = /^[\p{L}\p{N}][\p{L}\p{N} ._-]{1,39}$/u;

const bare = (host: string) => host.toLowerCase().replace(/^www\./, '');

function tagsIn(path: string | null | undefined): URLSearchParams {
  const query = (path ?? '').split('?')[1] ?? '';
  return new URLSearchParams(query.split('#')[0]);
}

/** The referrer's address, or null when there is none worth naming. */
function senderHost(
  referrer: string | null | undefined,
  ownHost: string | null | undefined,
): string | null {
  const raw = referrer?.trim();
  if (!raw) return null;
  let host: string;
  try {
    host = bare(new URL(raw).hostname);
  } catch {
    return null;
  }
  if (!host || PASSED_THROUGH.test(host)) return null;
  // Someone already on the shop: a page left open, or a second tab.
  if (ownHost && host === bare(ownHost.split(':')[0])) return null;
  return host;
}

export function visitSource(visit: {
  referrer?: string | null;
  /** The first page opened, with its query string. */
  path?: string | null;
  /** The shop's own address. */
  host?: string | null;
}): string {
  const tags = tagsIn(visit.path);
  const tag = (name: string) => (tags.get(name) ?? '').trim();

  if (GOOGLE_AD.some((id) => tags.has(id))) return 'Google ad';
  if (tags.has('ttclid')) return 'TikTok ad';

  const source = tag('utm_source');
  const medium = tag('utm_medium').toLowerCase();
  if (medium === 'email') return 'Email';

  const host = senderHost(visit.referrer, visit.host);
  const word = source.toLowerCase();
  const place =
    PLACES.find((p) => p.tags.includes(word) || (word && p.hosts.test(word))) ??
    (host ? PLACES.find((p) => p.hosts.test(host)) : undefined);

  if (place) {
    // An email isn't an ad, whatever its link says.
    return PAID.test(medium) && place.name !== 'Email'
      ? `${place.name} ad`
      : place.name;
  }
  // The merchant's own label, e.g. "flyer" or "lagos-fair".
  if (OWN_NAME.test(source)) return source;
  if (host) return host;

  // Click IDs added by an app that sent nothing else.
  if (tags.has('srsltid')) return 'Google';
  if (tags.has('igsh') || tags.has('igshid')) return 'Instagram';
  if (tags.has('fbclid')) return 'Facebook or Instagram';
  return DIRECT;
}
