import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { and, eq, ilike, inArray, isNull, sql } from 'drizzle-orm';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import {
  categories,
  inventoryLocations,
  productCategories,
  productChannels,
  productImages,
  productOptions,
  productOptionValues,
  products,
  productVariants,
  stores,
  variantLinks,
} from 'src/infrastructure/drizzle/schema';
import { receiptStoreCode } from 'src/domains/billing/payment/services/receipt-numbering';
import { trackVariantsAtLocations } from '../stock-rows';

/** How a destination variant was found, as the admin explains it. */
export type MatchSource = 'linked' | 'barcode' | 'name';

export type VariantMatch = {
  variantId: string;
  how: MatchSource;
};

/** A destination variant as the new-transfer page shows it. */
export type DestinationVariant = {
  id: string;
  productId: string;
  productName: string | null;
  title: string | null;
  sku: string | null;
  productStatus: string | null;
};

const norm = (v: string | null | undefined) => (v ?? '').trim().toLowerCase();

/**
 * Store to store (docs/transfers/plan.md, phase 3). Variants belong to one
 * store and SKUs are unique company-wide, so each line of a transfer into
 * another store needs the destination store's own variant. This finds it
 * (a saved link, then the barcode, then name and options), and when the
 * destination doesn't stock the product at all, copies it there as a
 * Draft, never published, when the transfer is dispatched.
 */
@Injectable()
export class TransferStoreMatchingService {
  constructor(@Inject(DRIZZLE) private readonly db: db) {}

  /** The stores two locations belong to. */
  async storesOf(
    companyId: string,
    fromLocationId: string,
    toLocationId: string,
    exec: db = this.db,
  ) {
    const rows = await exec
      .select({
        id: inventoryLocations.id,
        storeId: inventoryLocations.storeId,
      })
      .from(inventoryLocations)
      .where(
        and(
          eq(inventoryLocations.companyId, companyId),
          inArray(inventoryLocations.id, [fromLocationId, toLocationId]),
        ),
      )
      .execute();
    const byId = new Map(rows.map((r) => [r.id, r.storeId]));
    const fromStoreId = byId.get(fromLocationId);
    const toStoreId = byId.get(toLocationId);
    if (!fromStoreId || !toStoreId) {
      throw new BadRequestException(
        'Both locations must belong to this company.',
      );
    }
    return { fromStoreId, toStoreId, crossStore: fromStoreId !== toStoreId };
  }

  /**
   * The destination store's variant for each source variant, where one
   * can be told: a saved link (either way round), else exactly one
   * variant there with the same barcode, else exactly one with the same
   * product name and option values. Unmatched variants are left out.
   */
  async match(
    companyId: string,
    variantIds: string[],
    toStoreId: string,
    exec: db = this.db,
  ): Promise<Map<string, VariantMatch>> {
    const out = new Map<string, VariantMatch>();
    const ids = [...new Set(variantIds)];
    if (!ids.length) return out;

    // 1) Saved links, as made and the other way round.
    const linked = await exec
      .select({
        fromVariantId: variantLinks.fromVariantId,
        toVariantId: variantLinks.toVariantId,
      })
      .from(variantLinks)
      .innerJoin(
        productVariants,
        and(
          eq(productVariants.id, variantLinks.toVariantId),
          isNull(productVariants.deletedAt),
        ),
      )
      .where(
        and(
          eq(variantLinks.companyId, companyId),
          eq(variantLinks.toStoreId, toStoreId),
          inArray(variantLinks.fromVariantId, ids),
        ),
      )
      .execute();
    for (const l of linked) {
      out.set(l.fromVariantId, { variantId: l.toVariantId, how: 'linked' });
    }

    // The other way round: a link made going into the source's store.
    const reverse = await exec
      .select({
        sourceId: variantLinks.toVariantId,
        destId: variantLinks.fromVariantId,
      })
      .from(variantLinks)
      .where(
        and(
          eq(variantLinks.companyId, companyId),
          inArray(variantLinks.toVariantId, ids),
        ),
      )
      .execute();
    if (reverse.length) {
      const live = await exec
        .select({ id: productVariants.id })
        .from(productVariants)
        .where(
          and(
            eq(productVariants.storeId, toStoreId),
            isNull(productVariants.deletedAt),
            inArray(
              productVariants.id,
              reverse.map((r) => r.destId),
            ),
          ),
        )
        .execute();
      const liveIds = new Set(live.map((l) => l.id));
      for (const r of reverse) {
        if (!out.has(r.sourceId) && liveIds.has(r.destId)) {
          out.set(r.sourceId, { variantId: r.destId, how: 'linked' });
        }
      }
    }

    const rest = ids.filter((id) => !out.has(id));
    if (!rest.length) return out;

    // 2) and 3): compare with the destination store's live variants.
    const sources = await exec
      .select({
        id: productVariants.id,
        barcode: productVariants.barcode,
        option1: productVariants.option1,
        option2: productVariants.option2,
        option3: productVariants.option3,
        productName: products.name,
      })
      .from(productVariants)
      .innerJoin(products, eq(products.id, productVariants.productId))
      .where(
        and(
          eq(productVariants.companyId, companyId),
          inArray(productVariants.id, rest),
        ),
      )
      .execute();

    const barcodes = sources.map((s) => s.barcode?.trim()).filter(Boolean);
    const names = [...new Set(sources.map((s) => norm(s.productName)))].filter(
      Boolean,
    );
    const candidates = await exec
      .select({
        id: productVariants.id,
        barcode: productVariants.barcode,
        option1: productVariants.option1,
        option2: productVariants.option2,
        option3: productVariants.option3,
        productName: products.name,
      })
      .from(productVariants)
      .innerJoin(
        products,
        and(
          eq(products.id, productVariants.productId),
          isNull(products.deletedAt),
          sql`${products.productType} <> 'bundle'`,
        ),
      )
      .where(
        and(
          eq(productVariants.companyId, companyId),
          eq(productVariants.storeId, toStoreId),
          isNull(productVariants.deletedAt),
          sql`(${
            barcodes.length
              ? sql`trim(${productVariants.barcode}) in (${sql.join(
                  barcodes.map((b) => sql`${b}`),
                  sql`, `,
                )})`
              : sql`false`
          } or ${
            names.length
              ? sql`lower(trim(${products.name})) in (${sql.join(
                  names.map((n) => sql`${n}`),
                  sql`, `,
                )})`
              : sql`false`
          })`,
        ),
      )
      .execute();

    const sameOptions = (
      a: {
        option1: string | null;
        option2: string | null;
        option3: string | null;
      },
      b: {
        option1: string | null;
        option2: string | null;
        option3: string | null;
      },
    ) =>
      norm(a.option1) === norm(b.option1) &&
      norm(a.option2) === norm(b.option2) &&
      norm(a.option3) === norm(b.option3);

    for (const s of sources) {
      const code = s.barcode?.trim();
      const byBarcode = code
        ? candidates.filter((c) => c.barcode?.trim() === code)
        : [];
      if (byBarcode.length === 1) {
        out.set(s.id, { variantId: byBarcode[0].id, how: 'barcode' });
        continue;
      }
      const byName = candidates.filter(
        (c) => norm(c.productName) === norm(s.productName) && sameOptions(c, s),
      );
      if (byName.length === 1) {
        out.set(s.id, { variantId: byName[0].id, how: 'name' });
      }
    }
    return out;
  }

  /** The named variants, as the transfer page shows them. */
  async describe(
    companyId: string,
    variantIds: string[],
    exec: db = this.db,
  ): Promise<Map<string, DestinationVariant>> {
    const ids = [...new Set(variantIds)];
    if (!ids.length) return new Map();
    const rows = await exec
      .select({
        id: productVariants.id,
        productId: productVariants.productId,
        productName: products.name,
        title: productVariants.title,
        sku: productVariants.sku,
        productStatus: products.status,
      })
      .from(productVariants)
      .leftJoin(products, eq(products.id, productVariants.productId))
      .where(
        and(
          eq(productVariants.companyId, companyId),
          inArray(productVariants.id, ids),
        ),
      )
      .execute();
    return new Map(rows.map((r) => [r.id, r]));
  }

  /** Refuses a picked destination variant that isn't the destination store's. */
  async assertInStore(
    companyId: string,
    variantIds: string[],
    storeId: string,
    exec: db = this.db,
  ) {
    const ids = [...new Set(variantIds)];
    if (!ids.length) return;
    const rows = await exec
      .select({ id: productVariants.id })
      .from(productVariants)
      .where(
        and(
          eq(productVariants.companyId, companyId),
          eq(productVariants.storeId, storeId),
          isNull(productVariants.deletedAt),
          inArray(productVariants.id, ids),
        ),
      )
      .execute();
    if (rows.length !== ids.length) {
      throw new BadRequestException(
        "A matched item isn't a product of the store it's going to.",
      );
    }
  }

  /** Remembers a match, so the next transfer finds it on its own. */
  async saveLinks(
    tx: db,
    companyId: string,
    toStoreId: string,
    pairs: { fromVariantId: string; toVariantId: string }[],
  ) {
    if (!pairs.length) return;
    await tx
      .insert(variantLinks)
      .values(pairs.map((p) => ({ ...p, companyId, toStoreId })))
      .onConflictDoUpdate({
        target: [variantLinks.fromVariantId, variantLinks.toStoreId],
        set: { toVariantId: sql`excluded.to_variant_id` },
      })
      .execute();
  }

  /**
   * Copies source variants into the destination store as Draft products,
   * for lines with no match: name, description, photos (the same files),
   * options, price (blank when the stores' currencies differ), category
   * matched by name, barcode kept and a new SKU (the original plus the
   * store's code). One product per source product; a product copied by an
   * earlier transfer gets the new variants added. Returns source variant
   * to new variant.
   */
  async copyIntoStore(
    tx: db,
    companyId: string,
    toStoreId: string,
    sourceVariantIds: string[],
  ): Promise<Map<string, string>> {
    const created = new Map<string, string>();
    const ids = [...new Set(sourceVariantIds)];
    if (!ids.length) return created;

    const [store] = await tx
      .select({ name: stores.name, currency: stores.defaultCurrency })
      .from(stores)
      .where(and(eq(stores.companyId, companyId), eq(stores.id, toStoreId)))
      .execute();
    if (!store) throw new BadRequestException('Destination store not found.');
    const storeCode = receiptStoreCode(store.name);

    const sourceVariants = await tx
      .select()
      .from(productVariants)
      .where(
        and(
          eq(productVariants.companyId, companyId),
          inArray(productVariants.id, ids),
        ),
      )
      .execute();
    const productIds = [...new Set(sourceVariants.map((v) => v.productId))];

    for (const productId of productIds) {
      const variants = sourceVariants.filter((v) => v.productId === productId);
      const [source] = await tx
        .select()
        .from(products)
        .where(eq(products.id, productId))
        .execute();
      if (!source) continue;

      const sourceStore = await tx
        .select({ currency: stores.defaultCurrency })
        .from(stores)
        .where(eq(stores.id, source.storeId))
        .execute();
      const keepPrice = sourceStore[0]?.currency === store.currency;

      // A copy an earlier transfer made: any sibling variant linked there.
      const siblingLinks = await tx
        .select({ toProductId: productVariants.productId })
        .from(variantLinks)
        .innerJoin(
          productVariants,
          and(
            eq(productVariants.id, variantLinks.toVariantId),
            isNull(productVariants.deletedAt),
          ),
        )
        .innerJoin(
          products,
          and(
            eq(products.id, productVariants.productId),
            isNull(products.deletedAt),
          ),
        )
        .where(
          and(
            eq(variantLinks.companyId, companyId),
            eq(variantLinks.toStoreId, toStoreId),
            inArray(
              variantLinks.fromVariantId,
              tx
                .select({ id: productVariants.id })
                .from(productVariants)
                .where(eq(productVariants.productId, productId)),
            ),
          ),
        )
        .limit(1)
        .execute();

      let targetProductId = siblingLinks[0]?.toProductId ?? null;
      const imageMap = new Map<string, string>();

      if (!targetProductId) {
        const [copy] = await tx
          .insert(products)
          .values({
            companyId,
            storeId: toStoreId,
            name: source.name,
            description: source.description,
            slug: await this.uniqueSlug(tx, companyId, source.slug),
            status: 'draft',
            productType: source.productType,
            isGiftCard: source.isGiftCard,
            moq: source.moq,
            seoTitle: source.seoTitle,
            seoDescription: source.seoDescription,
            metadata: source.metadata ?? {},
            dimensionsImageUrl: source.dimensionsImageUrl,
            dimensionsImageStorageKey: source.dimensionsImageStorageKey,
          })
          .returning({ id: products.id })
          .execute();
        targetProductId = copy.id;

        // The same channels as the original; it's Draft, so it sells
        // nowhere until someone there publishes it.
        const channels = await tx
          .select({ channel: productChannels.channel })
          .from(productChannels)
          .where(eq(productChannels.productId, productId))
          .execute();
        if (channels.length) {
          await tx
            .insert(productChannels)
            .values(
              channels.map((c) => ({
                companyId,
                productId: copy.id,
                channel: c.channel,
              })),
            )
            .onConflictDoNothing()
            .execute();
        }

        // Product photos: the same files, new rows. Variant photos are
        // copied with their variants below.
        const photos = await tx
          .select()
          .from(productImages)
          .where(
            and(
              eq(productImages.productId, productId),
              isNull(productImages.variantId),
              isNull(productImages.deletedAt),
            ),
          )
          .execute();
        for (const p of photos) {
          const [img] = await tx
            .insert(productImages)
            .values({
              companyId,
              productId: copy.id,
              fileName: p.fileName,
              mimeType: p.mimeType,
              size: p.size,
              width: p.width,
              height: p.height,
              url: p.url,
              altText: p.altText,
              storageKey: p.storageKey,
              position: p.position,
            })
            .returning({ id: productImages.id })
            .execute();
          imageMap.set(p.id, img.id);
        }
        if (source.defaultImageId && imageMap.has(source.defaultImageId)) {
          await tx
            .update(products)
            .set({ defaultImageId: imageMap.get(source.defaultImageId) })
            .where(eq(products.id, copy.id))
            .execute();
        }

        // Categories with the same name in the destination store.
        const cats = await tx
          .select({ name: categories.name })
          .from(productCategories)
          .innerJoin(
            categories,
            eq(categories.id, productCategories.categoryId),
          )
          .where(eq(productCategories.productId, productId))
          .execute();
        if (cats.length) {
          const there = await tx
            .select({ id: categories.id, name: categories.name })
            .from(categories)
            .where(
              and(
                eq(categories.companyId, companyId),
                eq(categories.storeId, toStoreId),
                isNull(categories.deletedAt),
              ),
            )
            .execute();
          const wanted = new Set(cats.map((c) => norm(c.name)));
          const matched = there.filter((c) => wanted.has(norm(c.name)));
          if (matched.length) {
            await tx
              .insert(productCategories)
              .values(
                matched.map((c) => ({
                  companyId,
                  productId: copy.id,
                  categoryId: c.id,
                })),
              )
              .onConflictDoNothing()
              .execute();
          }
        }
      }

      // Options and the values these variants use, by position.
      const options = await tx
        .select()
        .from(productOptions)
        .where(
          and(
            eq(productOptions.productId, productId),
            isNull(productOptions.deletedAt),
          ),
        )
        .execute();
      for (const opt of options) {
        const [existingOpt] = await tx
          .select({ id: productOptions.id })
          .from(productOptions)
          .where(
            and(
              eq(productOptions.productId, targetProductId),
              eq(productOptions.name, opt.name),
            ),
          )
          .execute();
        const optionId =
          existingOpt?.id ??
          (
            await tx
              .insert(productOptions)
              .values({
                companyId,
                productId: targetProductId,
                name: opt.name,
                position: opt.position,
              })
              .returning({ id: productOptions.id })
              .execute()
          )[0].id;

        const key = `option${opt.position}` as
          | 'option1'
          | 'option2'
          | 'option3';
        const used = new Set(
          variants.map((v) => v[key]).filter((x): x is string => !!x),
        );
        if (!used.size) continue;
        const values = await tx
          .select()
          .from(productOptionValues)
          .where(
            and(
              eq(productOptionValues.productOptionId, opt.id),
              isNull(productOptionValues.deletedAt),
            ),
          )
          .execute();
        const rows = values
          .filter((v) => used.has(v.value))
          .map((v) => ({
            companyId,
            productOptionId: optionId,
            value: v.value,
            productColorId: v.productColorId,
            position: v.position,
          }));
        if (rows.length) {
          await tx
            .insert(productOptionValues)
            .values(rows)
            .onConflictDoNothing()
            .execute();
        }
      }

      // The variants, each with a new SKU.
      const newIds: string[] = [];
      for (const v of variants) {
        let imageId: string | null = v.imageId
          ? (imageMap.get(v.imageId) ?? null)
          : null;

        const [nv] = await tx
          .insert(productVariants)
          .values({
            companyId,
            productId: targetProductId,
            storeId: toStoreId,
            sku: await this.uniqueSku(tx, companyId, v.sku, storeCode),
            barcode: v.barcode,
            title: v.title,
            option1: v.option1,
            option2: v.option2,
            option3: v.option3,
            isActive: true,
            regularPrice: keepPrice ? v.regularPrice : '0',
            salePrice: keepPrice ? v.salePrice : null,
            costPrice: keepPrice ? v.costPrice : null,
            currency: store.currency,
            weight: v.weight,
            length: v.length,
            width: v.width,
            height: v.height,
            dimensionUnit: v.dimensionUnit,
            metadata: v.metadata ?? {},
          })
          .returning({ id: productVariants.id })
          .execute();

        // A variant's own photo (product photos came with a new copy;
        // an earlier copy has them already).
        if (v.imageId && !imageId) {
          const [photo] = await tx
            .select()
            .from(productImages)
            .where(eq(productImages.id, v.imageId))
            .execute();
          if (photo && !photo.deletedAt && photo.variantId) {
            const [img] = await tx
              .insert(productImages)
              .values({
                companyId,
                productId: targetProductId,
                variantId: photo.variantId ? nv.id : null,
                fileName: photo.fileName,
                mimeType: photo.mimeType,
                size: photo.size,
                width: photo.width,
                height: photo.height,
                url: photo.url,
                altText: photo.altText,
                storageKey: photo.storageKey,
                position: photo.position,
              })
              .returning({ id: productImages.id })
              .execute();
            imageId = img.id;
          }
        }
        if (imageId) {
          await tx
            .update(productVariants)
            .set({ imageId })
            .where(eq(productVariants.id, nv.id))
            .execute();
        }

        created.set(v.id, nv.id);
        newIds.push(nv.id);
      }

      const [target] = await tx
        .select({ defaultVariantId: products.defaultVariantId })
        .from(products)
        .where(eq(products.id, targetProductId))
        .execute();
      if (!target?.defaultVariantId && newIds[0]) {
        await tx
          .update(products)
          .set({ defaultVariantId: newIds[0], updatedAt: new Date() })
          .where(eq(products.id, targetProductId))
          .execute();
      }

      // Listed at every location there at 0, as every variant is.
      await trackVariantsAtLocations(tx, {
        companyId,
        storeId: toStoreId,
        variantIds: newIds,
      });
    }

    await this.saveLinks(
      tx,
      companyId,
      toStoreId,
      [...created].map(([fromVariantId, toVariantId]) => ({
        fromVariantId,
        toVariantId,
      })),
    );
    return created;
  }

  /** The original's slug, or with -2, -3… when the company has it already. */
  private async uniqueSlug(tx: db, companyId: string, base: string) {
    const rows = await tx
      .select({ slug: products.slug })
      .from(products)
      .where(
        and(
          eq(products.companyId, companyId),
          ilike(products.slug, `${base}%`),
        ),
      )
      .execute();
    const taken = new Set(rows.map((r) => r.slug));
    if (!taken.has(base)) return base;
    for (let n = 2; ; n++) {
      const candidate = `${base}-${n}`;
      if (!taken.has(candidate)) return candidate;
    }
  }

  /** "WR-01-SER", or -SER2… when that's taken: SKUs are company-wide. */
  private async uniqueSku(
    tx: db,
    companyId: string,
    sku: string | null,
    storeCode: string,
  ) {
    const base = `${(sku ?? 'ITEM').slice(0, 56)}-${storeCode}`;
    const rows = await tx
      .select({ sku: productVariants.sku })
      .from(productVariants)
      .where(
        and(
          eq(productVariants.companyId, companyId),
          ilike(productVariants.sku, `${base}%`),
        ),
      )
      .execute();
    const taken = new Set(rows.map((r) => r.sku));
    if (!taken.has(base)) return base;
    for (let n = 2; ; n++) {
      const candidate = `${base}${n}`;
      if (!taken.has(candidate)) return candidate;
    }
  }
}
