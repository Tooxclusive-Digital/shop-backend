import { Inject, Injectable, Logger } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { and, asc, eq } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  companies,
  inventoryLocations,
  productImages,
  products,
  productVariants,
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
import { runInDemo } from '../demo-context';
import { DEMO_OWNER_EMAIL } from '../demo-rules';
import {
  DEMO_CATEGORIES,
  DEMO_PRODUCTS,
  DemoPhoto,
  DemoProduct,
} from './itura-catalogue';

/** Where the demo store's website lives (docs/demo/plan.md). */
export const DEMO_STORE_DOMAIN =
  process.env.DEMO_STORE_DOMAIN ?? 'itura.salescenta.com';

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

/** Same numbers every night, so the demo looks the same each morning. */
function stockFor(seed: string, min: number, max: number): number {
  let h = 2166136261;
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return min + ((h >>> 0) % (max - min + 1));
}

/** Unsplash serves any size from the raw URL; a sensible one for a shop. */
function photoUrl(p: DemoPhoto): string {
  return `${p.url}&w=1600&q=80&fm=jpg&fit=max`;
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
  ) {}

  async build(): Promise<{ companyId: string; products: number }> {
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
        email: DEMO_OWNER_EMAIL,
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

    // 3) The store and its website address.
    const { store, warehouse } = await this.setup.createStoreWithDomains(
      companyId,
      {
        name: 'Ìtura',
        slug: 'itura',
        defaultCurrency: 'NGN',
        domains: [{ domain: DEMO_STORE_DOMAIN, isPrimary: true }],
      },
      // Passing the owner gives them access to the store, as the setup
      // page does.
      { id: ownerId, companyId, email: DEMO_OWNER_EMAIL } as User,
    );
    await this.setup.markSetupCompleted(ownerId);

    // 4) Two places stock lives: the warehouse (online orders) and the shop.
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

    // 5) Categories.
    const categoryIds = new Map<string, string>();
    for (const name of DEMO_CATEGORIES) {
      const c = await this.categories.createCategory(companyId, {
        storeId: store.id,
        name,
      });
      categoryIds.set(name, (c as { id: string }).id);
    }

    // 6) Products.
    for (const p of DEMO_PRODUCTS) {
      await this.addProduct(companyId, store.id, p, categoryIds, {
        ikejaId,
        lekkiId,
      });
    }

    this.logger.log(
      `Demo seed: built Ìtura (${companyId}) with ${DEMO_PRODUCTS.length} products`,
    );
    return { companyId, products: DEMO_PRODUCTS.length };
  }

  private async addProduct(
    companyId: string,
    storeId: string,
    p: DemoProduct,
    categoryIds: Map<string, string>,
    where: { ikejaId: string; lekkiId: string },
  ) {
    const colours = [...new Set(p.photos.map((ph) => ph.colour))];
    const sizes =
      p.sizes && !(p.sizes.length === 1 && p.sizes[0] === 'One size')
        ? p.sizes
        : [];
    const hasColour = colours.length > 1;
    const variable = hasColour || sizes.length > 0;
    const categoryId = categoryIds.get(p.category);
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
            }
          : {}),
        ...(imageId ? { existingImageId: imageId } : {}),
      });

      const key = `${p.ref}/${colour}/${size}`;
      const staged =
        STAGED[p.ref]?.[`${colour}/${size}`] ??
        STAGED[p.ref]?.[`*/${size}`] ??
        STAGED[p.ref]?.[`${colour}/*`];
      const [lo, hi] = p.category === 'Furniture' ? [2, 5] : [6, 24];
      const ikeja = staged?.ikeja ?? stockFor(`${key}/ikeja`, lo, hi);
      const lekki =
        p.where === 'both'
          ? (staged?.lekki ?? stockFor(`${key}/lekki`, 2, 9))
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
  }

  /** What Ìtura paid: about half the price for clothes, more for furniture. */
  private costOf(p: DemoProduct, price: number): number {
    const share = p.category === 'Furniture' ? 0.6 : 0.45;
    return Math.round((price * share) / 100) * 100;
  }
}
