import { StorefrontOverrideService } from '../services/storefront-override.service';

/**
 * Switching theme keeps what a merchant built, unless the new theme can't
 * draw their homepage.
 */
describe('switching a store to another theme', () => {
  /** The section types each theme starts with. */
  const presets: Record<string, string[]> = {
    modave: ['topCategories', 'latestProducts', 'bestSellersProducts'],
    venam: ['topCategories', 'latestProducts', 'bestSellersProducts'],
    adire: ['latestProducts', 'topCategories', 'bestSellersProducts'],
    balogun: ['bestSellersProducts', 'productCategoryGrid', 'shopByPrice'],
    clair: ['servicesMenu', 'team', 'latestProducts'],
    calla: ['servicesMenu', 'getTheLook', 'team', 'latestProducts'],
    lsahome: ['categoryBrowserSection', 'bestSellersProducts'],
  };

  /** What the switch writes to the store's draft. */
  const switchTheme = async (from: string, to: string) => {
    let written: Record<string, unknown> = {};
    const svc = Object.create(StorefrontOverrideService.prototype);
    Object.assign(svc, {
      assertStore: async () => ({ companyId: 'co', id: 'shop' }),
      cache: { bumpCompanyVersion: jest.fn() },
      db: {
        query: {
          storefrontOverrides: {
            findFirst: async () => ({
              themeId: from,
              pages: { home: { sections: [{ type: 'latestProducts' }] } },
            }),
          },
          storefrontThemes: {
            findMany: async () =>
              [from, to].map((key) => ({
                id: key,
                key,
                pages: {
                  home: { sections: presets[key].map((type) => ({ type })) },
                },
              })),
          },
        },
        update: () => ({
          set: (values: Record<string, unknown>) => {
            written = values;
            const done: any = { where: () => done, returning: () => done };
            done.execute = async () => [values];
            return done;
          },
        }),
      },
    });
    await svc.upsertOverride('co', 'shop', { themeId: to, status: 'draft' });
    return written;
  };

  it.each([
    ['modave', 'balogun'],
    ['venam', 'balogun'],
    ['adire', 'balogun'],
    ['balogun', 'adire'],
    ['balogun', 'venam'],
    ['modave', 'adire'],
    ['calla', 'clair'],
    ['clair', 'calla'],
  ])('keeps the homepage from %s to %s', async (from, to) => {
    const written = await switchTheme(from, to);
    expect(written.themeId).toBe(to);
    expect(written).not.toHaveProperty('pages');
  });

  it.each([
    ['modave', 'clair'],
    ['clair', 'balogun'],
    ['calla', 'balogun'],
    ['lsahome', 'adire'],
  ])('starts the homepage afresh from %s to %s', async (from, to) => {
    expect(await switchTheme(from, to)).toMatchObject({
      themeId: to,
      pages: {},
    });
  });
});
