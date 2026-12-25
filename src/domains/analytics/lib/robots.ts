/**
 * Robots that open a shop's pages: search and ad crawlers, link checkers,
 * uptime checks. Many run the page's scripts as a browser does, so they
 * were counted as visitors. Meta alone checks every page an ad or a
 * catalogue links to.
 */

/**
 * How a visit was told to be a robot's:
 * - crawler: its browser name says so;
 * - automated: a browser driven by a program (navigator.webdriver);
 * - data centre: it comes from a cloud company's servers, not from a home,
 *   an office or a phone. The one guess of the three, so a visitor who goes
 *   on to do something only a shopper does is counted after all.
 */
export type RobotReason = 'crawler' | 'automated' | 'data centre';
export const DATA_CENTRE: RobotReason = 'data centre';

const CRAWLER =
  /bot\b|crawl|spider|slurp|facebookexternalhit|facebookcatalog|meta-external|google-|googleother|mediapartners|bingpreview|chatgpt-user|headless|phantomjs|lighthouse|pagespeed|gtmetrix|pingdom|screaming frog|site24x7|python-|^(curl|wget)\//i;

/** Cubot makes phones: its name isn't a robot's. */
const CUBOT = /cubot/gi;

/**
 * Networks that belong to cloud companies and to Meta (AS numbers). Left
 * out on purpose: Cloudflare, Akamai and Fastly (Apple's Private Relay and
 * other people's traffic leaves through them) and the hosts most VPNs use.
 */
const CLOUD_NETWORKS = new Set([
  32934,
  54115,
  63293, // Meta
  16509,
  14618,
  8987, // Amazon
  396982, // Google Cloud
  8075, // Microsoft
  31898, // Oracle
  24940,
  213230, // Hetzner
  14061, // DigitalOcean
  16276, // OVH
  63949, // Linode
  51167, // Contabo
  12876, // Scaleway
  45102,
  37963, // Alibaba
  132203,
  45090, // Tencent
  136907,
  55990, // Huawei Cloud
]);

/** Why this visit is a robot's, or null when it looks like a person's. */
export function robotReason(visit: {
  userAgent?: string | null;
  /** The browser says a program is driving it. */
  automated?: boolean | null;
  /** The AS number of the visitor's network, if known. */
  network?: number | null;
}): RobotReason | null {
  const name = (visit.userAgent ?? '').replace(CUBOT, '').trim();
  // Every real browser gives a name.
  if (!name || CRAWLER.test(name)) return 'crawler';
  if (visit.automated) return 'automated';
  if (visit.network && CLOUD_NETWORKS.has(visit.network)) return DATA_CENTRE;
  return null;
}

/**
 * Events only a visitor's own click sends. A page view and an announcement
 * being shown happen by themselves.
 */
const ACTIONS = new Set([
  'add_to_cart',
  'begin_checkout',
  'purchase',
  'whatsapp_click',
  'announcement_click',
  'announcement_code_copy',
]);

export const isAction = (event: string) => ACTIONS.has(event);
