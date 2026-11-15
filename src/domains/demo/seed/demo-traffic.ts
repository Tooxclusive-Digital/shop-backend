import { randomBytes } from 'node:crypto';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  storefrontEvents,
  storefrontSessions,
} from 'src/infrastructure/drizzle/schema';
import { DemoTimeline } from './demo-timeline';
import type { DemoWebsiteOrder } from './demo-history.service';

type Place = {
  city: string;
  region: string;
  country: string;
  lat: number;
  lon: number;
  weight: number;
};

/** Where Ìtura's visitors are: mostly Lagos, then Abuja and the diaspora. */
const PLACES: Place[] = [
  {
    city: 'Lekki',
    region: 'Lagos',
    country: 'NG',
    lat: 6.4474,
    lon: 3.472,
    weight: 14,
  },
  {
    city: 'Ikeja',
    region: 'Lagos',
    country: 'NG',
    lat: 6.6018,
    lon: 3.3515,
    weight: 10,
  },
  {
    city: 'Victoria Island',
    region: 'Lagos',
    country: 'NG',
    lat: 6.4281,
    lon: 3.4219,
    weight: 7,
  },
  {
    city: 'Yaba',
    region: 'Lagos',
    country: 'NG',
    lat: 6.5095,
    lon: 3.3711,
    weight: 7,
  },
  {
    city: 'Surulere',
    region: 'Lagos',
    country: 'NG',
    lat: 6.4969,
    lon: 3.3481,
    weight: 6,
  },
  {
    city: 'Ajah',
    region: 'Lagos',
    country: 'NG',
    lat: 6.4698,
    lon: 3.5852,
    weight: 5,
  },
  {
    city: 'Ikoyi',
    region: 'Lagos',
    country: 'NG',
    lat: 6.4549,
    lon: 3.4366,
    weight: 5,
  },
  {
    city: 'Gbagada',
    region: 'Lagos',
    country: 'NG',
    lat: 6.555,
    lon: 3.387,
    weight: 4,
  },
  {
    city: 'Abuja',
    region: 'FCT',
    country: 'NG',
    lat: 9.0765,
    lon: 7.3986,
    weight: 13,
  },
  {
    city: 'Port Harcourt',
    region: 'Rivers',
    country: 'NG',
    lat: 4.8156,
    lon: 7.0498,
    weight: 7,
  },
  {
    city: 'Ibadan',
    region: 'Oyo',
    country: 'NG',
    lat: 7.3775,
    lon: 3.947,
    weight: 5,
  },
  {
    city: 'Enugu',
    region: 'Enugu',
    country: 'NG',
    lat: 6.4584,
    lon: 7.5464,
    weight: 3,
  },
  {
    city: 'Benin City',
    region: 'Edo',
    country: 'NG',
    lat: 6.335,
    lon: 5.6037,
    weight: 2,
  },
  {
    city: 'Kano',
    region: 'Kano',
    country: 'NG',
    lat: 12.0022,
    lon: 8.592,
    weight: 2,
  },
  {
    city: 'Owerri',
    region: 'Imo',
    country: 'NG',
    lat: 5.4836,
    lon: 7.0333,
    weight: 1,
  },
  {
    city: 'Accra',
    region: 'Greater Accra',
    country: 'GH',
    lat: 5.6037,
    lon: -0.187,
    weight: 2,
  },
  {
    city: 'London',
    region: 'England',
    country: 'GB',
    lat: 51.5072,
    lon: -0.1276,
    weight: 4,
  },
  {
    city: 'Houston',
    region: 'Texas',
    country: 'US',
    lat: 29.7604,
    lon: -95.3698,
    weight: 2,
  },
  {
    city: 'Toronto',
    region: 'Ontario',
    country: 'CA',
    lat: 43.6532,
    lon: -79.3832,
    weight: 1,
  },
];

/** Where they come from, as the browser reports it ('' is direct). */
const SOURCES: { referrer: string; weight: number }[] = [
  { referrer: 'https://l.instagram.com/', weight: 36 },
  { referrer: '', weight: 24 },
  { referrer: 'https://www.google.com/', weight: 17 },
  { referrer: 'https://web.whatsapp.com/', weight: 11 },
  { referrer: 'https://m.facebook.com/', weight: 6 },
  { referrer: 'https://www.tiktok.com/', weight: 4 },
  { referrer: 'https://www.bing.com/', weight: 2 },
];

/** Busier in the evening, Lagos time. */
const HOUR_WEIGHTS = [
  1, 1, 0.5, 0.3, 0.3, 0.5, 1.5, 3, 4, 4, 4, 4.5, 5, 5, 4.5, 4.5, 5, 6, 7.5,
  8.5, 9, 8, 5.5, 3,
];

/** Days the shop ran Instagram ads (see the expenses): more visitors. */
const AD_DAYS = new Set([44, 43, 42, 29, 28, 27, 14, 13, 12]);

type Page = { path: string; title: string };

export type DemoTrafficInput = {
  companyId: string;
  storeId: string;
  days: number;
  products: { slug: string; name: string }[];
  categories: { slug: string; name: string }[];
  websiteOrders: DemoWebsiteOrder[];
};

function seeded(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const weighted = <T>(items: T[], weightOf: (t: T) => number): T => {
    const total = items.reduce((s, i) => s + weightOf(i), 0);
    let r = next() * total;
    for (const i of items) {
      r -= weightOf(i);
      if (r <= 0) return i;
    }
    return items[items.length - 1];
  };
  return {
    next,
    int: (min: number, max: number) =>
      min + Math.floor(next() * (max - min + 1)),
    pick: <T>(list: T[]): T => list[Math.floor(next() * list.length)],
    chance: (p: number) => next() < p,
    weighted,
  };
}

/**
 * Website visits for the demo store (docs/demo/plan.md): who came, from
 * where, which pages they read, and how far they got towards buying. The
 * same rows the storefront's analytics tag writes (storefront_sessions,
 * storefront_events), added in bulk once the rest of the history is in
 * place, because there are thousands of them.
 *
 * Purchases come only from the real website orders, each with the visit
 * that led to it; other visits stop at a cart or a checkout, as most do.
 */
export class DemoTraffic {
  private readonly sessions: (typeof storefrontSessions.$inferInsert)[] = [];
  private readonly events: (typeof storefrontEvents.$inferInsert)[] = [];
  private readonly rng = seeded(424242);

  constructor(
    private readonly db: db,
    private readonly input: DemoTrafficInput,
  ) {}

  async build(): Promise<{ sessions: number; events: number }> {
    const { days } = this.input;
    for (let d = days; d >= 0; d--) this.day(d);
    for (const order of this.input.websiteOrders) this.orderVisit(order);

    for (let i = 0; i < this.sessions.length; i += 500) {
      await this.db
        .insert(storefrontSessions)
        .values(this.sessions.slice(i, i + 500))
        .onConflictDoNothing()
        .execute();
    }
    for (let i = 0; i < this.events.length; i += 1000) {
      await this.db
        .insert(storefrontEvents)
        .values(this.events.slice(i, i + 1000))
        .execute();
    }
    return { sessions: this.sessions.length, events: this.events.length };
  }

  private day(d: number) {
    const { days } = this.input;
    const rng = this.rng;
    const noon = DemoTimeline.lagos(d, 12);
    const weekday = noon.getUTCDay();
    const dayFactor =
      weekday === 6 ? 1.25 : weekday === 0 ? 0.85 : weekday === 5 ? 1.1 : 1;
    const trend = 1 + (days - d) * 0.006;
    const ads = AD_DAYS.has(d) ? 1.45 : 1;
    const noise = 0.88 + rng.next() * 0.24;
    let count = Math.round(95 * dayFactor * trend * ads * noise);

    // Today only up to now.
    const nowMs = Date.now() - 10 * 60_000;
    if (d === 0) {
      const lagosHour = new Date(nowMs + 3_600_000).getUTCHours();
      const share =
        HOUR_WEIGHTS.slice(0, lagosHour).reduce((s, w) => s + w, 0) /
        HOUR_WEIGHTS.reduce((s, w) => s + w, 0);
      count = Math.round(count * share);
    }

    for (let i = 0; i < count; i++) {
      const hour = rng.weighted(
        HOUR_WEIGHTS.map((w, h) => ({ h, w })),
        (x) => x.w,
      ).h;
      const start = DemoTimeline.lagos(d, hour, rng.int(0, 59));
      start.setUTCSeconds(rng.int(0, 59));
      if (start.getTime() > nowMs) continue;
      const source = rng.weighted(SOURCES, (s) =>
        AD_DAYS.has(d) && s.referrer.includes('instagram')
          ? s.weight * 2
          : s.weight,
      );
      this.visit(
        start,
        source.referrer,
        rng.weighted(PLACES, (p) => p.weight),
      );
    }
  }

  /** One visit that didn't buy: some pages, perhaps a cart or a checkout. */
  private visit(start: Date, referrer: string, place: Place) {
    const rng = this.rng;
    const sessionId = sid();
    const pageCount = rng.weighted(
      [
        { n: 1, w: 35 },
        { n: 2, w: 20 },
        { n: 3, w: 15 },
        { n: 4, w: 10 },
        { n: 5, w: 8 },
        { n: 6, w: 6 },
        { n: 8, w: 6 },
      ],
      (x) => x.w,
    ).n;

    const pages: Page[] = [this.landing(referrer)];
    while (pages.length < pageCount) pages.push(this.nextPage());

    let t = start.getTime();
    for (const page of pages) {
      this.event(sessionId, 'page_view', t, page, referrer);
      t += rng.int(15, 140) * 1000;
    }

    const product = [...pages]
      .reverse()
      .find((p) => p.path.startsWith('/products/'));
    if (product && pageCount >= 2 && rng.chance(0.09)) {
      this.event(sessionId, 'add_to_cart', t, product, referrer);
      t += rng.int(20, 90) * 1000;
      if (rng.chance(0.4)) {
        const checkout = { path: '/checkout', title: 'Checkout | Ìtura' };
        this.event(sessionId, 'page_view', t, checkout, referrer);
        this.event(sessionId, 'begin_checkout', t + 1000, checkout, referrer);
        t += rng.int(60, 300) * 1000;
      }
    } else if (product && rng.chance(0.03)) {
      this.event(sessionId, 'whatsapp_click', t, product, referrer);
    }

    this.session(
      sessionId,
      start.getTime(),
      t,
      pages[pages.length - 1].path,
      referrer,
      place,
    );
  }

  /** The visit behind a real website order, ending in its purchase. */
  private orderVisit(order: DemoWebsiteOrder) {
    const rng = this.rng;
    const sessionId = sid();
    const referrer = rng.weighted(
      [
        { r: 'https://l.instagram.com/', w: 5 },
        { r: '', w: 3 },
        { r: 'https://www.google.com/', w: 2 },
      ],
      (x) => x.w,
    ).r;
    const place =
      PLACES.find((p) => p.city === order.city) ??
      PLACES.find((p) => p.region === order.state) ??
      PLACES[0];

    const end = order.at.getTime();
    let t = end - rng.int(6, 25) * 60_000;
    const start = t;
    const links = {
      cartId: order.cartId,
      checkoutId: order.checkoutId,
      orderId: order.orderId,
    };

    this.event(sessionId, 'page_view', t, this.landing(referrer), referrer);
    for (const page of order.pages) {
      t += rng.int(40, 160) * 1000;
      this.event(sessionId, 'page_view', t, page, referrer);
      this.event(sessionId, 'add_to_cart', t + 20_000, page, referrer, {
        cartId: order.cartId,
      });
    }
    const checkout = { path: '/checkout', title: 'Checkout | Ìtura' };
    this.event(sessionId, 'page_view', end - 120_000, checkout, referrer, {
      cartId: order.cartId,
    });
    this.event(sessionId, 'begin_checkout', end - 119_000, checkout, referrer, {
      cartId: order.cartId,
      checkoutId: order.checkoutId,
    });
    const thanks = { path: '/order/thank-you', title: 'Thank you | Ìtura' };
    this.event(sessionId, 'page_view', end, thanks, referrer, links);
    this.event(sessionId, 'purchase', end + 1000, thanks, referrer, links);

    this.session(
      sessionId,
      start,
      end + 1000,
      thanks.path,
      referrer,
      place,
      links,
    );
  }

  private landing(referrer: string): Page {
    const rng = this.rng;
    if (referrer.includes('instagram') || referrer.includes('tiktok')) {
      return rng.chance(0.6) ? this.productPage() : HOME;
    }
    if (referrer.includes('google') || referrer.includes('bing')) {
      return rng.chance(0.5) ? this.productPage() : this.collectionPage();
    }
    return rng.chance(0.75) ? HOME : this.productPage();
  }

  private nextPage(): Page {
    const r = this.rng.next();
    if (r < 0.58) return this.productPage();
    if (r < 0.83) return this.collectionPage();
    if (r < 0.92) return HOME;
    if (r < 0.96) return { path: '/about-us', title: 'About Us | Ìtura' };
    return { path: '/contact', title: 'Contact | Ìtura' };
  }

  private productPage(): Page {
    const p = this.rng.pick(this.input.products);
    return { path: `/products/${p.slug}`, title: `${p.name} | Ìtura` };
  }

  private collectionPage(): Page {
    const c = this.rng.pick(this.input.categories);
    return { path: `/collections/${c.slug}`, title: `${c.name} | Ìtura` };
  }

  private event(
    sessionId: string,
    event: string,
    atMs: number,
    page: Page,
    referrer: string,
    links: {
      cartId?: string | null;
      checkoutId?: string | null;
      orderId?: string | null;
    } = {},
  ) {
    this.events.push({
      companyId: this.input.companyId,
      storeId: this.input.storeId,
      sessionId,
      event,
      path: page.path,
      referrer,
      title: page.title,
      cartId: links.cartId ?? null,
      checkoutId: links.checkoutId ?? null,
      orderId: links.orderId ?? null,
      paymentId: null,
      ts: new Date(atMs),
      meta: null,
    });
  }

  private session(
    sessionId: string,
    startMs: number,
    endMs: number,
    lastPath: string,
    referrer: string,
    place: Place,
    links: {
      cartId?: string | null;
      checkoutId?: string | null;
      orderId?: string | null;
    } = {},
  ) {
    const jitter = () => (this.rng.next() - 0.5) * 0.06;
    this.sessions.push({
      companyId: this.input.companyId,
      storeId: this.input.storeId,
      sessionId,
      firstSeenAt: new Date(startMs),
      lastSeenAt: new Date(endMs),
      lastPath,
      referrer,
      cartId: links.cartId ?? null,
      checkoutId: links.checkoutId ?? null,
      orderId: links.orderId ?? null,
      paymentId: null,
      country: place.country,
      region: place.region,
      city: place.city,
      latitude: place.lat + jitter(),
      longitude: place.lon + jitter(),
      meta: null,
    });
  }
}

const HOME: Page = {
  path: '/',
  title: 'Ìtura | Clothing and home, made in Lagos',
};

/** A visitor id like the analytics tag's, random per visit. */
function sid(): string {
  return `sf_${randomBytes(12).toString('hex')}`;
}
