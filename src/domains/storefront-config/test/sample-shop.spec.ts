import { of, throwError } from 'rxjs';
import { NotFoundException } from '@nestjs/common';
import {
  borrowSections,
  SampleShopService,
} from '../services/sample-shop.service';
import {
  isEmptyAnswer,
  markSamples,
  SampleProductsInterceptor,
  SampleServicesInterceptor,
} from 'src/channels/storefront/common/interceptor/sample-content.interceptor';
import { lastValueFrom } from 'rxjs';

const SAMPLE = { storeId: 'sample', companyId: 'demo', marked: true };

/** Answers by whichever store is on the request, as the endpoints do. */
function ask(
  answers: Record<string, unknown>,
  { count = 0, query = {}, source = SAMPLE as typeof SAMPLE | null } = {},
) {
  const req: any = { storeId: 'mine', companyId: 'me', query, headers: {} };
  const seen: string[] = [];
  const next = {
    handle: () => {
      seen.push(req.storeId);
      const answer = answers[req.storeId];
      return answer instanceof Error ? throwError(() => answer) : of(answer);
    },
  };
  const samples: any = {
    sourceFor: () => Promise.resolve(source),
    ownProducts: () => Promise.resolve(count),
    hasOwnServices: () => Promise.resolve(count > 0),
  };
  const context: any = { switchToHttp: () => ({ getRequest: () => req }) };
  const run = async (Kind: any): Promise<any> =>
    lastValueFrom(await new Kind(samples).intercept(context, next));
  return { req, seen, run };
}

const products = (...slugs: string[]) => slugs.map((slug) => ({ slug }));

describe('sample products', () => {
  it('leaves an open shop alone', async () => {
    const { run, seen } = ask({ mine: [] }, { source: null });
    expect(await run(SampleProductsInterceptor)).toEqual([]);
    expect(seen).toEqual(['mine']);
  });

  it('fills an empty shop with marked samples and restores the request', async () => {
    const { run, req } = ask({ mine: [], sample: products('a', 'b') });
    expect(await run(SampleProductsInterceptor)).toEqual([
      { slug: 'a', is_sample: true },
      { slug: 'b', is_sample: true },
    ]);
    expect([req.storeId, req.companyId]).toEqual(['mine', 'me']);
  });

  it("puts the shop's own first and stops at the page size", async () => {
    const { run } = ask(
      { mine: products('own'), sample: products('own', 'a', 'b', 'c') },
      { count: 1, query: { limit: '3' } },
    );
    const slugs = (await run(SampleProductsInterceptor)).map(
      (p: any) => p.slug,
    );
    expect(slugs).toEqual(['own', 'a', 'b']);
  });

  it('adds no samples after the first page, or once there are enough', async () => {
    const later = ask(
      { mine: [], sample: products('a') },
      { count: 2, query: { offset: '12' } },
    );
    expect(await later.run(SampleProductsInterceptor)).toEqual([]);
    const enough = ask({ mine: [], sample: products('a') }, { count: 8 });
    expect(await enough.run(SampleProductsInterceptor)).toEqual([]);
  });

  it('opens a sample product, and still 404s what neither shop has', async () => {
    const missing = new NotFoundException('Product not found');
    const found = ask({ mine: missing, sample: { slug: 'a' } }, { count: 1 });
    expect(await found.run(SampleProductsInterceptor)).toEqual({
      slug: 'a',
      is_sample: true,
    });
    const neither = ask({ mine: missing, sample: missing }, { count: 1 });
    await expect(neither.run(SampleProductsInterceptor)).rejects.toBe(missing);
    expect(neither.req.storeId).toBe('mine');
  });

  it('does not mark them in a demo shop', async () => {
    const { run } = ask(
      { mine: [], sample: products('a') },
      { source: { ...SAMPLE, marked: false } },
    );
    expect(await run(SampleProductsInterceptor)).toEqual(products('a'));
  });
});

describe('sample services', () => {
  const closed = [{ dayOfWeek: 0, open: null, close: null }];
  const nine = [{ dayOfWeek: 1, open: '09:00', close: '19:00' }];
  const sample = {
    team: ['x'],
    hours: nine,
    timezone: 'Z',
    location: { city: 'Lekki' },
  };

  it('lends the address and hours too, marked, while the shop has neither', async () => {
    const { run } = ask({
      mine: { team: [], hours: closed, timezone: null, location: null },
      sample,
    });
    expect(await run(SampleServicesInterceptor)).toMatchObject({
      team: ['x'],
      hours: nine,
      location: { city: 'Lekki', is_sample: true },
    });
  });

  it('does not mark the address in a demo shop', async () => {
    const { run } = ask(
      { mine: { team: [], hours: closed, location: null }, sample },
      { source: { ...SAMPLE, marked: false } },
    );
    expect((await run(SampleServicesInterceptor)).location).toEqual({
      city: 'Lekki',
    });
  });

  it("never mixes a sample address or hours with the shop's own", async () => {
    const address = { city: 'Ibadan' };
    const withAddress = ask({
      mine: { team: [], hours: closed, timezone: null, location: address },
      sample,
    });
    expect(await withAddress.run(SampleServicesInterceptor)).toMatchObject({
      team: ['x'],
      hours: closed,
      location: address,
    });
    const withHours = ask({
      mine: { team: [], hours: nine, timezone: 'UTC', location: null },
      sample,
    });
    expect(await withHours.run(SampleServicesInterceptor)).toMatchObject({
      timezone: 'UTC',
      location: null,
    });
  });

  it("shows only the shop's own once it has a service", async () => {
    const { run, seen } = ask(
      { mine: products('cut'), sample: products('a') },
      { count: 1 },
    );
    expect(await run(SampleServicesInterceptor)).toEqual(products('cut'));
    expect(seen).toEqual(['mine']);
  });
});

describe('sample answers', () => {
  it('knows an empty collection', () => {
    expect(isEmptyAnswer({ category: null, products: [] })).toBe(true);
    expect(isEmptyAnswer({ parent: null, groups: [] })).toBe(true);
    expect(isEmptyAnswer({ team: [] })).toBe(false);
  });

  it('marks products inside a collection, not the collection', () => {
    expect(markSamples({ category: 'c', products: products('a') })).toEqual({
      category: 'c',
      products: [{ slug: 'a', is_sample: true }],
    });
  });

  const page = (section: object) => ({
    home: { sections: [{ title: 'Mine', ...section }] },
  });
  const borrowed = (own: object, sample: object, marked?: boolean) =>
    borrowSections(page(own), page(sample), marked).home.sections[0];

  it('borrows photos and reviews, marked, only where the shop has none', () => {
    for (const type of ['workGallery', 'testimonials']) {
      expect(
        borrowed({ type, items: [] }, { type, title: 'Theirs', items: [1] }),
      ).toEqual({
        type,
        title: 'Mine',
        items: [1],
        enabled: true,
        is_sample: true,
      });
      const own = { type, title: 'Mine', items: [2] };
      expect(borrowed(own, { type, items: [1] })).toEqual(own);
    }
  });

  it('keeps a borrowed section off the page where either shop does', () => {
    const type = 'workGallery';
    const off = { type, enabled: false, items: [1] };
    expect(borrowed({ type, items: [] }, off).enabled).toBe(false);
    expect(
      borrowed({ type, enabled: false, items: [] }, { type, items: [1] })
        .enabled,
    ).toBe(false);
  });

  it('borrows a look whole, only until the shop starts its own', () => {
    const type = 'getTheLook';
    const sample = {
      type,
      title: 'Theirs',
      subtitle: 'About braids',
      serviceSlug: 'braids',
      items: [{ productSlug: 'oil' }],
    };
    expect(borrowed({ type, items: [] }, sample)).toEqual({
      ...sample,
      enabled: true,
      is_sample: true,
    });
    expect(borrowed({ type, enabled: false }, sample).enabled).toBe(false);
    const own = { type, title: 'Mine', serviceSlug: 'cut', items: [] };
    expect(borrowed(own, sample)).toEqual(own);
  });

  it('borrows the photo of the place, unmarked in a demo shop', () => {
    const type = 'visit';
    const sample = { type, image: { src: 'room' } };
    expect(borrowed({ type }, sample).image).toEqual({
      src: 'room',
      is_sample: true,
    });
    expect(borrowed({ type }, sample, false).image).toEqual({ src: 'room' });
    expect(borrowed({ type, image: { src: 'mine' } }, sample).image).toEqual({
      src: 'mine',
    });
  });
});

describe('who gets samples', () => {
  /** Answers the service's queries in the order it makes them. */
  function shop(answers: unknown[][], preview: boolean) {
    const db: any = {};
    for (const step of ['select', 'from', 'leftJoin', 'where', 'limit'])
      db[step] = () => db;
    db.execute = () => Promise.resolve(answers.shift() ?? []);
    const tokens: any = { verify: () => preview };
    const service = new SampleShopService(db, tokens, {} as any);
    return service.sourceFor({
      storeId: 'mine',
      companyId: 'me',
      headers: preview ? { 'x-preview-token': 't' } : {},
    });
  }

  const PUBLISHED = [{ id: 'o' }];
  const THEMES = [
    { status: 'published', sampleStoreId: 'old-theme' },
    { status: 'draft', sampleStoreId: 'new-theme' },
  ];
  const DEMO = [{ storeId: 'demo', companyId: 'us' }];

  it('gives them to anyone before the shop opens', async () => {
    const source = await shop([[], [THEMES[1]], DEMO], false);
    expect(source).toEqual({ storeId: 'demo', companyId: 'us', marked: true });
  });

  it('never gives them to visitors once it has opened', async () => {
    expect(await shop([PUBLISHED, [], [], THEMES, DEMO], false)).toBeNull();
  });

  it('gives them to the preview of an opened shop that is still empty', async () => {
    const source = await shop([PUBLISHED, [], [], THEMES, DEMO], true);
    expect(source?.storeId).toBe('demo');
  });

  it('but not once the shop has something of its own', async () => {
    const product = [{ id: 'p' }];
    expect(await shop([PUBLISHED, product, THEMES, DEMO], true)).toBeNull();
  });
});
