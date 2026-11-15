import { Inject, Injectable, Logger } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { and, asc, eq, isNull, lt, sql } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  companies,
  inventoryLocations,
  productImages,
  products,
  productVariants,
  notifications,
  media,
  categories as categoriesTable,
  deals,
  pipelineStages,
  users,
} from 'src/infrastructure/drizzle/schema';
import { CompaniesService } from 'src/domains/companies/companies.service';
import { SetupService } from 'src/domains/setup/setup.service';
import { User } from 'src/domains/iam/types/user.type';
import { SubscriptionPlansService } from 'src/domains/subscriptions/services/subscription-plans.service';
import { CompanySubscriptionsService } from 'src/domains/subscriptions/services/company-subscriptions.service';
import { CategoriesService } from 'src/domains/catalog/services/categories.service';
import { ProductsService } from 'src/domains/catalog/services/products.service';
import { OptionsService } from 'src/domains/catalog/services/options.service';
import { VariantsService } from 'src/domains/catalog/services/variants.service';
import { InventoryLocationsService } from 'src/domains/commerce/inventory/services/inventory-locations.service';
import { InventoryStockService } from 'src/domains/commerce/inventory/services/inventory-stock.service';
import { ProductColorsService } from 'src/domains/catalog/services/product-colors.service';
import { BundleComponentsService } from 'src/domains/catalog/services/bundle-components.service';
import { CacheService } from 'src/infrastructure/cache/cache.service';
import { runInDemo } from '../demo-context';
import { DEMO_OWNER_EMAIL } from '../demo-rules';
import {
  DEMO_BUNDLE_PHOTOS,
  DEMO_CATEGORIES,
  DEMO_PRODUCTS,
  DemoProduct,
  photoUrl,
} from './itura-catalogue';
import { DEMO_STORE_DOMAIN } from './demo-store-domain';
import { DemoTimeline } from './demo-timeline';
import {
  DemoCtx,
  DemoCustomerRef,
  DemoSetupService,
} from './demo-setup.service';
import { DemoHistoryService, HISTORY_DAYS } from './demo-history.service';
import { DemoTraffic } from './demo-traffic';
import { DEMO_CUSTOMERS, DEMO_TEAM } from './itura-people';
import { ITURA_COLLECTION_COPY, ITURA_COLOURS } from './itura-colours';

/**
 * Staged stock (docs/demo/catalogue.md, "Stock moments"), so low stock and
 * sold-out sizes have something to show. Keyed by catalogue ref, then
 * "Colour/Size" (either part may be '*').
 */
const STAGED: Record<
  number,
  Record<string, { ikeja: number; lekki: number }>
> = {
  // Low stock: one left, at the shop.
  5: { 'Terracotta/M': { ikeja: 0, lekki: 1 } },
  // Low stock: two left.
  4: { 'Teal/L/XL': { ikeja: 0, lekki: 2 } },
  // Sold out everywhere.
  13: { 'Plum/XXL': { ikeja: 0, lekki: 0 } },
};

/** On sale, by catalogue ref: the website's "On sale" row and the till. */
const ON_SALE: Record<number, number> = {
  20: 0.8, // Knit Polo
  23: 0.8, // Striped Pyjama Set
  26: 0.85, // Leather Slides
  28: 0.8, // Woven Market Basket
  30: 0.8, // Ankara Clutch
  31: 0.8, // Beaded Necklace
};

export type DemoBuildResult = {
  companyId: string;
  products: number;
  events: number;
  failed: number;
  websiteOrders: number;
  visits: number;
};

type AddedProduct = {
  productId: string;
  category: string;
  firstPhoto: string | null;
  staged: string[];
};

/** Same numbers every night, so the demo looks the same each morning. */
function stockFor(seed: string, min: number, max: number): number {
  let h = 2166136261;
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return min + ((h >>> 0) % (max - min + 1));
}

function code(text: string, len: number): string {
  return (
    text
      .normalize('NFD')
      .replace(/[^A-Za-z0-9]/g, '')
      .toUpperCase()
      .slice(0, len) || 'X'
  );
}

/**
 * Builds Ìtura, the public demo's store, through the same services a
 * merchant's own clicks go through (docs/demo/plan.md): sign-up, store
 * setup, locations, categories, products, variants and stock.
 *
 * Runs inside the demo context, so nothing it triggers (the sign-up
 * emails, the new-merchant alert) leaves SalesCenta.
 */
@Injectable()
export class DemoSeedService {
  private readonly logger = new Logger(DemoSeedService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly companiesService: CompaniesService,
    private readonly setup: SetupService,
    private readonly plans: SubscriptionPlansService,
    private readonly subscriptions: CompanySubscriptionsService,
    private readonly categories: CategoriesService,
    private readonly productsService: ProductsService,
    private readonly options: OptionsService,
    private readonly variants: VariantsService,
    private readonly locations: InventoryLocationsService,
    private readonly stock: InventoryStockService,
    private readonly cache: CacheService,
    private readonly demoSetup: DemoSetupService,
    private readonly history: DemoHistoryService,
    private readonly productColors: ProductColorsService,
    private readonly bundles: BundleComponentsService,
  ) {}

  /** Palette colours by name, made on first use. */
  private readonly colourIds = new Map<string, string>();

  async build(): Promise<DemoBuildResult> {
    return runInDemo('seed', () => this.buildInDemo());
  }

  private async buildInDemo() {
    // 1) Sign up, as Ìtura's owner. Nobody signs in with the password:
    //    visitors get in through POST /demo/enter.
    const registered = await this.companiesService.register(
      {
        companyName: 'Ìtura',
        slug: 'itura',
        country: 'Nigeria',
        useCase: 'retail',
        firstName: 'Kemi',
        lastName: 'Adeyemi',
        // A stand-in address while it's built: the demo's sign-in looks the
        // owner up by DEMO_OWNER_EMAIL, so nobody gets into a half-built
        // store (they see "being refreshed" instead). The real address is
        // switched on as the very last step, below.
        email: `building-${Date.now()}@demo.salescenta.invalid`,
        password: randomBytes(24).toString('base64url'),
      },
      { emailPreVerified: true },
    );
    const companyId = registered.company.id;
    const ownerId = registered.user.id;

    await this.db
      .update(companies)
      .set({ publicDemo: true, updatedAt: new Date() })
      .where(eq(companies.id, companyId))
      .execute();

    // 2) On Pro, so every feature a growing shop uses is open.
    const pro = await this.plans.getByName('Pro');
    if (pro) {
      await this.subscriptions.activate(
        companyId,
        pro.id,
        'annual',
        'paystack',
      );
    } else {
      this.logger.warn('Demo seed: no Pro plan found; Ìtura stays on trial');
    }

    const owner = {
      ...(await this.ownerUser(ownerId)),
      permissions: registered.permissions ?? [],
    };
    const timeline = new DemoTimeline(this.db);
    const at = DemoTimeline.lagos;

    // 3) Two and a half months ago: the store, its two locations and the catalogue.
    const shop = await timeline.at(at(75, 9, 0), () =>
      this.buildShop(companyId, owner),
    );
    const ctx: DemoCtx = {
      companyId,
      storeId: shop.storeId,
      owner,
      ikejaId: shop.ikejaId,
      lekkiId: shop.lekkiId,
    };

    // 4) The setup checklist and settings, over the next few days.
    const { logoUrl, shippingOptions } = await timeline.at(
      at(74, 10, 0),
      async () => {
        const url = await this.demoSetup.storeDetails(ctx);
        await this.demoSetup.plugins(ctx);
        await this.demoSetup.payments(ctx);
        await this.demoSetup.tax(ctx);
        const options = await this.demoSetup.shippingOptions(ctx);
        await this.demoSetup.branding(ctx, url);
        await this.demoSetup.loyaltyProgramme(ctx);
        await this.demoSetup.discountCodes(ctx);
        return { logoUrl: url, shippingOptions: options };
      },
    );
    const expenseCategories = await timeline.at(at(74, 15, 0), () =>
      this.demoSetup.expenseCategories(ctx),
    );
    const team = await timeline.at(at(73, 11, 0), () =>
      this.demoSetup.team(ctx),
    );
    const pipeline = await timeline.at(at(73, 15, 30), () =>
      this.demoSetup.pipeline(ctx),
    );
    await timeline.at(at(72, 16, 0), () =>
      this.demoSetup.website(
        ctx,
        logoUrl,
        shop.heroPhoto,
        DEMO_CATEGORIES.map((name) => ({
          name,
          slug: shop.categories.get(name)?.slug ?? '',
          photo: shop.categories.get(name)?.photo ?? null,
        })).filter((c) => c.slug),
      ),
    );

    // 5) Customers, met over the following weeks.
    const customers: DemoCustomerRef[] = [];
    for (const [i, person] of DEMO_CUSTOMERS.entries()) {
      const [added] = await timeline.at(at(70 - i, 12, 0), () =>
        this.demoSetup.addCustomers(ctx, [person]),
      );
      customers.push(added);
    }

    // 6) Two months of trading.
    const member = (role: string) => {
      const m = DEMO_TEAM.find((t) => t.role === role);
      return (m && team[m.email]) ?? owner;
    };
    const { events, failed, websiteOrders } = await this.history.build({
      ctx,
      timeline,
      team: {
        cashier: member('sales'),
        manager: member('manager'),
        accountant: member('accountant'),
        stock: member('inventory_manager'),
      },
      customers,
      expenseCategories,
      staged: shop.staged,
      categoryOf: shop.categoryOf,
      owner,
      pipeline,
      shippingOptions,
    });

    // 7) Move it all back to when it happened. The sign-up ran before the
    //    timeline started, so the company and its owner are dated here.
    await timeline.apply(companyId);
    const signedUp = at(76, 9, 0);
    await this.db
      .update(companies)
      .set({ createdAt: signedUp })
      .where(eq(companies.id, companyId))
      .execute();
    await this.db
      .update(users)
      .set({ createdAt: signedUp })
      .where(eq(users.id, ownerId))
      .execute();

    // A shop owner has read last week's notifications.
    await this.db
      .update(notifications)
      .set({ readAt: sql`${notifications.createdAt} + interval '2 hours'` })
      .where(
        and(
          eq(notifications.companyId, companyId),
          isNull(notifications.readAt),
          lt(notifications.createdAt, at(2, 0, 0)),
        ),
      )
      .execute();

    // The team keeps its follow-ups current: the oldest open deals are a
    // day or two late, the rest due today or over the coming days.
    const open = await this.db
      .select({ id: deals.id })
      .from(deals)
      .innerJoin(pipelineStages, eq(pipelineStages.id, deals.stageId))
      .where(
        and(eq(deals.companyId, companyId), eq(pipelineStages.type, 'open')),
      )
      .orderBy(asc(deals.createdAt))
      .execute();
    const offsets = [2, 1, 0, 0, -1, -2, -3, -4, -5, -6];
    for (const [i, deal] of open.entries()) {
      await this.db
        .update(deals)
        .set({ nextFollowUpAt: at(offsets[i] ?? -7, 10, 0) })
        .where(eq(deals.id, deal.id))
        .execute();
    }

    // 8) Website visits, including the ones behind the website orders.
    const catalogue = await this.db
      .select({ slug: products.slug, name: products.name })
      .from(products)
      .where(eq(products.companyId, companyId))
      .execute();
    const traffic = await new DemoTraffic(this.db, {
      companyId,
      storeId: shop.storeId,
      days: HISTORY_DAYS,
      products: catalogue,
      categories: DEMO_CATEGORIES.map((name) => ({
        name,
        slug: shop.categories.get(name)?.slug ?? '',
      })).filter((c) => c.slug),
      websiteOrders,
    }).build();
    await this.cache.bumpCompanyVersion(companyId).catch(() => undefined);

    // 9) Open the doors: visitors can sign in from here on.
    await this.db
      .update(users)
      .set({ email: DEMO_OWNER_EMAIL })
      .where(eq(users.id, ownerId))
      .execute();

    this.logger.log(
      `Demo seed: built Ìtura (${companyId}): ${DEMO_PRODUCTS.length} products, ${customers.length} customers, ${events} history events (${failed} failed), ${websiteOrders.length} website orders, ${traffic.sessions} visits`,
    );
    return {
      companyId,
      products: DEMO_PRODUCTS.length,
      events,
      failed,
      websiteOrders: websiteOrders.length,
      visits: traffic.sessions,
    };
  }

  /** The signed-up owner, as the services expect an acting user. */
  private async ownerUser(ownerId: string): Promise<User> {
    const [row] = await this.db
      .select({
        id: users.id,
        email: users.email,
        companyId: users.companyId,
        firstName: users.firstName,
        lastName: users.lastName,
      })
      .from(users)
      .where(eq(users.id, ownerId))
      .limit(1)
      .execute();
    return {
      id: row.id,
      email: row.email,
      companyId: row.companyId,
      firstName: row.firstName ?? 'Kemi',
      lastName: row.lastName ?? 'Adeyemi',
      role: 'owner',
      username: row.email,
      password: '',
      permissions: [],
    };
  }

  /** The store, its locations, categories and products. */
  private async buildShop(companyId: string, owner: User) {
    // The store and its website address. Passing the owner gives them
    // access to the store, as the setup page does.
    const { store, warehouse } = await this.setup.createStoreWithDomains(
      companyId,
      {
        name: 'Ìtura',
        slug: 'itura',
        defaultCurrency: 'NGN',
        domains: [{ domain: DEMO_STORE_DOMAIN, isPrimary: true }],
      },
      owner,
    );
    await this.setup.markSetupCompleted(owner.id);

    // Two places stock lives: the warehouse (online orders) and the shop.
    const ikejaId = (warehouse as { id: string }).id;
    await this.db
      .update(inventoryLocations)
      .set({
        name: 'Ikeja warehouse',
        city: 'Ikeja',
        region: 'Lagos',
        country: 'Nigeria',
        addressLine1: '14 Adeniyi Jones Avenue',
      })
      .where(
        and(
          eq(inventoryLocations.companyId, companyId),
          eq(inventoryLocations.id, ikejaId),
        ),
      )
      .execute();
    const lekki = await this.locations.createLocation(companyId, {
      storeId: store.id,
      name: 'Lekki shop',
      type: 'store',
      addressLine1: '22 Admiralty Way',
      city: 'Lekki',
      region: 'Lagos',
      country: 'Nigeria',
      isDefault: false,
      fulfillsOnlineOrders: false,
    });
    const lekkiId = (lekki as { id: string }).id;

    const categories = new Map<
      string,
      { id: string; slug: string; photo: string | null }
    >();
    for (const name of DEMO_CATEGORIES) {
      // Its featured image: the first photo of its first product, added
      // to the media library and picked from there, as in the admin.
      const photo = DEMO_PRODUCTS.find((p) => p.category === name)?.photos[0];
      let imageMediaId: string | undefined;
      if (photo) {
        const [row] = await this.db
          .insert(media)
          .values({
            companyId,
            storeId: store.id,
            fileName: `${name.toLowerCase()}.jpg`,
            mimeType: 'image/jpeg',
            url: photoUrl(photo),
            altText: name,
            folder: 'collections',
          })
          .returning({ id: media.id })
          .execute();
        imageMediaId = row.id;
      }
      const c = (await this.categories.createCategory(companyId, {
        storeId: store.id,
        name,
        description: ITURA_COLLECTION_COPY[name],
        ...(imageMediaId
          ? { imageMediaId, imageAltText: `${name} at Ìtura` }
          : {}),
      })) as { id: string; slug: string };
      categories.set(name, {
        id: c.id,
        slug: c.slug,
        photo: photo ? photoUrl(photo) : null,
      });
    }

    const staged = new Set<string>();
    const categoryOf = new Map<string, string>();
    const productIds = new Map<string, string>();
    let heroPhoto: string | null = null;
    for (const p of DEMO_PRODUCTS) {
      const added = await this.addProduct(companyId, store.id, p, categories, {
        ikejaId,
        lekkiId,
      });
      added.staged.forEach((id) => staged.add(id));
      categoryOf.set(added.productId, added.category);
      productIds.set(p.name, added.productId);
      heroPhoto ??= added.firstPhoto;
    }

    await this.addBundles(companyId, store.id, productIds, categories);
    await this.dressSaleCollection(companyId, store.id);

    return {
      storeId: store.id,
      ikejaId,
      lekkiId,
      categories,
      staged,
      categoryOf,
      heroPhoto,
    };
  }

  private async addProduct(
    companyId: string,
    storeId: string,
    p: DemoProduct,
    categories: Map<string, { id: string }>,
    where: { ikejaId: string; lekkiId: string },
  ): Promise<AddedProduct> {
    const colours = [...new Set(p.photos.map((ph) => ph.colour))];
    const sizes =
      p.sizes && !(p.sizes.length === 1 && p.sizes[0] === 'One size')
        ? p.sizes
        : [];
    const hasColour = colours.length > 1;
    const variable = hasColour || sizes.length > 0;
    const categoryId = categories.get(p.category)?.id;
    const sale = ON_SALE[p.ref];
    const salePriceOf = (price: number) =>
      sale ? String(Math.round((price * sale) / 500) * 500) : undefined;
    const staged: string[] = [];
    const ref = String(p.ref).padStart(3, '0');

    const product = (await this.productsService.createProduct(companyId, {
      storeId,
      name: p.name,
      description: p.description,
      status: 'active',
      productType: variable ? 'variable' : 'simple',
      categoryIds: categoryId ? [categoryId] : [],
      ...(variable
        ? {}
        : {
            sku: `ITU-${ref}`,
            regularPrice: String(p.price),
            costPrice: String(this.costOf(p, p.price)),
            ...(sale ? { salePrice: salePriceOf(p.price) } : {}),
          }),
    })) as { id: string };

    // Photos from Unsplash: hotlinked, so they're added as rows rather
    // than uploaded (createProduct only takes our own S3 keys).
    const imageByColour = new Map<string, string>();
    let firstImageId: string | null = null;
    for (const [i, photo] of p.photos.entries()) {
      const [img] = await this.db
        .insert(productImages)
        .values({
          companyId,
          productId: product.id,
          url: photoUrl(photo),
          altText: hasColour ? `${p.name}, ${photo.colour}` : p.name,
          mimeType: 'image/jpeg',
          position: i + 1,
        })
        .returning({ id: productImages.id })
        .execute();
      firstImageId ??= img.id;
      if (!imageByColour.has(photo.colour)) {
        imageByColour.set(photo.colour, img.id);
      }
    }
    if (firstImageId) {
      await this.db
        .update(products)
        .set({ defaultImageId: firstImageId, updatedAt: new Date() })
        .where(eq(products.id, product.id))
        .execute();
    }

    // Options: Colour first, then Size.
    if (hasColour) {
      const opt = (await this.options.createOption(companyId, product.id, {
        name: 'Colour',
        position: 1,
      })) as { id: string };
      for (const [i, value] of colours.entries()) {
        await this.options.createOptionValue(companyId, opt.id, {
          value,
          position: i + 1,
          productColorId: await this.colourId(companyId, value),
        });
      }
    }
    if (sizes.length) {
      const opt = (await this.options.createOption(companyId, product.id, {
        name: 'Size',
        position: hasColour ? 2 : 1,
      })) as { id: string };
      for (const [i, value] of sizes.entries()) {
        await this.options.createOptionValue(companyId, opt.id, {
          value,
          position: i + 1,
        });
      }
    }
    if (variable) {
      await this.variants.generateVariantsForProduct(companyId, product.id);
    }

    const rows = await this.db
      .select({
        id: productVariants.id,
        option1: productVariants.option1,
        option2: productVariants.option2,
      })
      .from(productVariants)
      .where(
        and(
          eq(productVariants.companyId, companyId),
          eq(productVariants.productId, product.id),
        ),
      )
      .orderBy(asc(productVariants.createdAt))
      .execute();

    for (const v of rows) {
      const colour = hasColour ? (v.option1 ?? colours[0]) : colours[0];
      const size = hasColour ? (v.option2 ?? '') : (v.option1 ?? '');
      const price = (size && p.sizePrices?.[size]) || p.price;
      const imageId = imageByColour.get(colour) ?? firstImageId ?? undefined;

      await this.variants.updateVariant(companyId, v.id, {
        removeSalePrice: false,
        ...(variable
          ? {
              sku: [
                `ITU-${ref}`,
                ...(hasColour ? [code(colour, 3)] : []),
                ...(size ? [code(size, 8)] : []),
              ].join('-'),
              regularPrice: String(price),
              costPrice: String(this.costOf(p, price)),
              ...(sale ? { salePrice: salePriceOf(price) } : {}),
            }
          : {}),
        ...(imageId ? { existingImageId: imageId } : {}),
      });

      const key = `${p.ref}/${colour}/${size}`;
      const staged_ =
        STAGED[p.ref]?.[`${colour}/${size}`] ??
        STAGED[p.ref]?.[`*/${size}`] ??
        STAGED[p.ref]?.[`${colour}/*`];
      if (staged_) staged.push(v.id);
      const [lo, hi] = p.category === 'Furniture' ? [2, 5] : [6, 24];
      const ikeja = staged_?.ikeja ?? stockFor(`${key}/ikeja`, lo, hi);
      const lekki =
        p.where === 'both'
          ? (staged_?.lekki ?? stockFor(`${key}/lekki`, 2, 9))
          : 0;

      await this.stock.setInventoryLevel(
        companyId,
        v.id,
        ikeja,
        0,
        undefined,
        undefined,
        { locationId: where.ikejaId },
      );
      if (lekki > 0) {
        await this.stock.setInventoryLevel(
          companyId,
          v.id,
          lekki,
          0,
          undefined,
          undefined,
          { locationId: where.lekkiId },
        );
      }
    }
    return {
      productId: product.id,
      category: p.category,
      firstPhoto: p.photos[0] ? photoUrl(p.photos[0]) : null,
      staged,
    };
  }

  /**
   * The Sale collection appears by itself once something is on sale; give
   * it a photo and a line like the others.
   */
  private async dressSaleCollection(companyId: string, storeId: string) {
    const [sale] = await this.db
      .select({ id: categoriesTable.id })
      .from(categoriesTable)
      .where(
        and(
          eq(categoriesTable.companyId, companyId),
          eq(categoriesTable.storeId, storeId),
          eq(categoriesTable.slug, 'sale'),
        ),
      )
      .limit(1)
      .execute();
    const photo = DEMO_PRODUCTS.find((p) => p.ref === 23)?.photos[0];
    if (!sale || !photo) return;
    const [row] = await this.db
      .insert(media)
      .values({
        companyId,
        storeId,
        fileName: 'sale.jpg',
        mimeType: 'image/jpeg',
        url: photoUrl(photo),
        altText: 'Sale',
        folder: 'collections',
      })
      .returning({ id: media.id })
      .execute();
    await this.categories.updateCategory(companyId, sale.id, {
      description: 'Last pieces and seasonal favourites, while stock lasts.',
      imageMediaId: row.id,
      imageAltText: 'Sale at Ìtura',
    });
  }

  /** The palette colour for a colourway, made the first time it's used. */
  private async colourId(
    companyId: string,
    name: string,
  ): Promise<string | null> {
    const hex = ITURA_COLOURS[name];
    if (!hex) return null;
    const known = this.colourIds.get(`${companyId}:${name}`);
    if (known) return known;
    const { color } = await this.productColors.createColor(companyId, {
      name,
      hex,
      position: this.colourIds.size + 1,
    });
    this.colourIds.set(`${companyId}:${name}`, color.id);
    return color.id;
  }

  /**
   * Bundles, made as on the Bundles page: a bundle product, then its
   * components and the discount for buying them together.
   */
  private async addBundles(
    companyId: string,
    storeId: string,
    productIds: Map<string, string>,
    categories: Map<string, { id: string }>,
  ) {
    const bundles: {
      name: string;
      description: string;
      category: string;
      discountPercent: number;
      components: [string, number][];
    }[] = [
      {
        name: 'The Lounge Set',
        description:
          'Satin pyjamas, a waffle robe and leather slides: the slow Sunday, sorted. 10% less than buying them apart.',
        category: 'Loungewear',
        discountPercent: 10,
        components: [
          ['Satin Pyjama Set', 1],
          ['Waffle Robe', 1],
          ['Leather Slides', 1],
        ],
      },
      {
        name: 'The Wedding Guest Edit',
        description:
          'Gele, clutch and beads chosen to go together, for the owambe season. 12% less than buying them apart.',
        category: 'Accessories',
        discountPercent: 12,
        components: [
          ['Aso-Oke Gele', 1],
          ['Ankara Clutch', 1],
          ['Beaded Necklace', 1],
        ],
      },
      {
        name: 'The Hosting Table',
        description:
          'Dinner plates, a table runner and cushion covers for the next time everyone comes round. 10% less than buying them apart.',
        category: 'Home',
        discountPercent: 10,
        components: [
          ['Ceramic Dinner Plates, set of 4', 1],
          ['Striped Table Runner', 1],
          ['Patterned Cushion Cover', 2],
        ],
      },
      {
        name: 'Shea & Soap Gift Box',
        description:
          'The raw shea butter and the black soap, tied up in a kraft box for gifting. 10% less than buying them apart.',
        category: 'Beauty',
        discountPercent: 10,
        components: [
          ['Raw Shea Butter, 250 g', 1],
          ['African Black Soap, 200 g', 1],
        ],
      },
    ];

    for (const b of bundles) {
      const items = b.components
        .map(([name, quantity]) => ({
          componentProductId: productIds.get(name) ?? '',
          quantity,
        }))
        .filter((i) => i.componentProductId);
      if (items.length < 2) continue;
      const categoryId = categories.get(b.category)?.id;
      const bundle = (await this.productsService.createProduct(companyId, {
        storeId,
        name: b.name,
        description: b.description,
        status: 'active',
        productType: 'bundle',
        categoryIds: categoryId ? [categoryId] : [],
      })) as { id: string };
      await this.bundles.setBundleComponents(
        companyId,
        bundle.id,
        items,
        b.discountPercent,
      );

      // A photo of its own where there is one (the gift box), added as
      // the products' photos are.
      const photo = DEMO_BUNDLE_PHOTOS[b.name];
      if (photo) {
        const [img] = await this.db
          .insert(productImages)
          .values({
            companyId,
            productId: bundle.id,
            url: photoUrl(photo),
            altText: b.name,
            mimeType: 'image/jpeg',
            position: 1,
          })
          .returning({ id: productImages.id })
          .execute();
        await this.db
          .update(products)
          .set({ defaultImageId: img.id, updatedAt: new Date() })
          .where(eq(products.id, bundle.id))
          .execute();
      }
    }
  }

  /** What Ìtura paid: about half the price for clothes, more for furniture. */
  private costOf(p: DemoProduct, price: number): number {
    const share = p.category === 'Furniture' ? 0.6 : 0.45;
    return Math.round((price * share) / 100) * 100;
  }
}
