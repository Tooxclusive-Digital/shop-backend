import { Inject, Injectable } from '@nestjs/common';
import { and, eq, isNull } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  products,
  services,
  storefrontOverrides,
  storefrontThemes,
  stores,
} from 'src/infrastructure/drizzle/schema';
import { StorefrontConfigService } from './storefront-config.service';
import { StorefrontPreviewTokenService } from './storefront-preview-token.service';

/** Samples stop once a shop has this many products of its own. */
export const ENOUGH_PRODUCTS = 8;

/** Homepage sections whose photos or reviews can be borrowed. */
const BORROWED_SECTIONS = ['workGallery', 'testimonials'];

export type SampleSource = {
  storeId: string;
  companyId: string;
  /** Say which items are samples; one of our demo shops doesn't. */
  marked: boolean;
};

/** What StorefrontGuard puts on the request. */
type StorefrontRequest = {
  storeId: string;
  companyId: string;
  showsSamples?: boolean;
  headers: Record<string, unknown>;
  query?: Record<string, unknown>;
  sampleSource?: Promise<SampleSource | null>;
};

/**
 * A theme points at one of our demo shops, and a shop that hasn't opened yet
 * borrows that shop's products, services and photos, so it looks like the
 * theme's picture. Nothing is copied into the merchant's account, nothing can
 * be bought until the shop opens (ShopOpenGuard), and once it has opened its
 * visitors never see a sample; only the merchant's private preview does, while
 * the shop is empty. Our demo shops marked `shows_samples` always do.
 */
@Injectable()
export class SampleShopService {
  private readonly opened = new Set<string>();

  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly previewTokens: StorefrontPreviewTokenService,
    private readonly configs: StorefrontConfigService,
  ) {}

  /** The request carries this store's own, unexpired preview link. */
  isPreview(req: StorefrontRequest): boolean {
    const token = req.headers['x-preview-token'] ?? req.query?.preview_token;
    return (
      typeof token === 'string' &&
      !!token &&
      this.previewTokens.verify(token, req.storeId)
    );
  }

  /** The shop to borrow from, or null, as it is for every open shop. */
  sourceFor(req: StorefrontRequest): Promise<SampleSource | null> {
    // Kept on the request: the store ids on it are swapped while borrowing.
    req.sampleSource ??= this.findSource(req);
    return req.sampleSource;
  }

  /**
   * Never published, so it hasn't opened: visitors can look around it, but
   * not buy or book. A published shop stays published, so that answer is
   * remembered and open shops aren't asked about again.
   */
  async isUnopened(storeId: string): Promise<boolean> {
    if (this.opened.has(storeId)) return false;
    const [published] = await this.db
      .select({ id: storefrontOverrides.id })
      .from(storefrontOverrides)
      .where(
        and(
          eq(storefrontOverrides.storeId, storeId),
          eq(storefrontOverrides.status, 'published'),
        ),
      )
      .limit(1)
      .execute();
    if (published) this.opened.add(storeId);
    return !published;
  }

  private async findSource(
    req: StorefrontRequest,
  ): Promise<SampleSource | null> {
    const demo = req.showsSamples === true;
    // "Hide samples", in the merchant's preview.
    if (!demo && req.headers['x-hide-samples']) return null;
    if (!demo && !(await this.isUnopened(req.storeId))) {
      // Opened before: visitors never see a sample again. The merchant still
      // does in the private preview, while the shop has nothing of its own.
      if (!this.isPreview(req) || !(await this.isEmpty(req.storeId)))
        return null;
    }

    const overrides = await this.db
      .select({
        status: storefrontOverrides.status,
        sampleStoreId: storefrontThemes.sampleStoreId,
      })
      .from(storefrontOverrides)
      .leftJoin(
        storefrontThemes,
        eq(storefrontThemes.id, storefrontOverrides.themeId),
      )
      .where(eq(storefrontOverrides.storeId, req.storeId))
      .execute();

    const published = overrides.find((o) => o.status === 'published');
    const draft = overrides.find((o) => o.status === 'draft');

    // Visitors to a demo shop see what is published; everyone else who gets
    // samples is looking at the draft.
    const sampleStoreId = (demo ? (published ?? draft) : (draft ?? published))
      ?.sampleStoreId;
    if (!sampleStoreId || sampleStoreId === req.storeId) return null;

    const [sample] = await this.db
      .select({ storeId: stores.id, companyId: stores.companyId })
      .from(stores)
      .where(
        and(
          eq(stores.id, sampleStoreId),
          eq(stores.isActive, true),
          isNull(stores.deletedAt),
        ),
      )
      .limit(1)
      .execute();

    return sample ? { ...sample, marked: !demo } : null;
  }

  /** How many products the shop sells itself, counted up to enough. */
  async ownProducts(storeId: string): Promise<number> {
    const rows = await this.db
      .select({ id: products.id })
      .from(products)
      .where(
        and(
          eq(products.storeId, storeId),
          eq(products.status, 'active'),
          isNull(products.deletedAt),
        ),
      )
      .limit(ENOUGH_PRODUCTS)
      .execute();
    return rows.length;
  }

  private async isEmpty(storeId: string): Promise<boolean> {
    return (
      (await this.ownProducts(storeId)) === 0 &&
      !(await this.hasOwnServices(storeId))
    );
  }

  async hasOwnServices(storeId: string): Promise<boolean> {
    const rows = await this.db
      .select({ id: services.id })
      .from(services)
      .where(
        and(
          eq(services.storeId, storeId),
          eq(services.isActive, true),
          isNull(services.deletedAt),
        ),
      )
      .limit(1)
      .execute();
    return rows.length > 0;
  }

  /**
   * The storefront's config, with what only the storefront needs to know:
   * whether this is a preview, whether the shop has opened, whether it has
   * samples, and the sample shop's photos and reviews where the shop has none. Never used for the admin's
   * copy, which the customiser saves back.
   */
  async withSamples<T extends Record<string, any>>(
    req: StorefrontRequest,
    config: T,
  ): Promise<T> {
    const preview = this.isPreview(req);
    const source = await this.sourceFor(req);
    const unopened =
      req.showsSamples !== true && (await this.isUnopened(req.storeId));
    if (!preview && !source && !unopened) return config;

    const meta = {
      ...(config.meta ?? {}),
      ...(preview && { preview }),
      ...(unopened && { unopened }),
    };
    if (!source) return { ...config, meta };

    const sample: Record<string, any> = await this.configs.getResolvedByStoreId(
      source.storeId,
    );
    return {
      ...config,
      pages: borrowSections(config.pages, sample.pages, source.marked),
      meta: {
        ...meta,
        samples: source.marked ? 'marked' : 'demo',
        hasProducts:
          config.meta?.hasProducts || sample.meta?.hasProducts || false,
      },
    };
  }
}

/**
 * Fills the empty borrowed sections; anything the merchant added stays. What
 * is borrowed says so (unless one of our demo shops shows it), so a visitor
 * can't take a sample review or address for the shop's own.
 */
export function borrowSections(pages: any, samplePages: any, marked = true) {
  const sections = pages?.home?.sections;
  const samples = samplePages?.home?.sections;
  if (!Array.isArray(sections) || !Array.isArray(samples)) return pages;
  const mark = marked ? { is_sample: true } : {};

  return {
    ...pages,
    home: {
      ...pages.home,
      sections: sections.map((section: any) => {
        const sample = samples.find((s: any) => s?.type === section?.type);
        if (!sample) return section;
        // The photo of the place, for beside a borrowed address.
        if (
          section.type === 'visit' &&
          !section.image?.src &&
          sample.image?.src
        )
          return { ...section, image: { ...sample.image, ...mark } };
        // A service and what goes with it: whole or not at all, as the words
        // are about those very products.
        if (section.type === 'getTheLook') {
          if (section.serviceSlug || section.items?.length) return section;
          if (!sample.serviceSlug || !sample.items?.length) return section;
          return {
            ...sample,
            ...mark,
            enabled: section.enabled !== false && sample.enabled !== false,
          };
        }
        if (!BORROWED_SECTIONS.includes(section.type)) return section;
        if (section.items?.length || !sample.items?.length) return section;
        return {
          ...section,
          ...mark,
          items: sample.items,
          // Left off the homepage where the design leaves it off.
          enabled: section.enabled !== false && sample.enabled !== false,
        };
      }),
    },
  };
}
