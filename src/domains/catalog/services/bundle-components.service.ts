import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  products,
  productImages,
  productOptions,
  productOptionValues,
  productVariants,
  bundleComponents,
  bundleSettings,
} from 'src/infrastructure/drizzle/schema';
import { AuditLogService } from 'src/infrastructure/audit/audit-log.service';
import { User } from 'src/domains/iam/types/user.type';
import {
  BundleComponentInput,
  BundlePricingInput,
} from '../input/bundle-component.type';
import { normaliseOptionName } from '../utils/bundle-selections';
import { bundleSettingsOf } from './bundle-availability.service';

// Admin-facing CRUD for a bundle's items and its price rule. An item here
// is a whole PRODUCT: the shopper picks its variant (one per unit when the
// item is ×2 or more), from every active variant or only the ones the
// merchant ticks, with shared options picked once for the whole bundle.
@Injectable()
export class BundleComponentsService {
  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly auditService: AuditLogService,
  ) {}

  private async assertIsBundleProduct(
    companyId: string,
    bundleProductId: string,
  ) {
    const product = await this.db.query.products.findFirst({
      where: and(
        eq(products.companyId, companyId),
        eq(products.id, bundleProductId),
      ),
      columns: {
        id: true,
        productType: true,
        defaultImageId: true,
      },
    });

    if (!product) throw new NotFoundException('Product not found');
    if (product.productType !== 'bundle') {
      throw new BadRequestException('This product is not a bundle');
    }

    return product;
  }

  /** Each product's options in position order, with their values. */
  private async optionsFor(productIds: string[]) {
    if (!productIds.length)
      return new Map<string, { name: string; values: string[] }[]>();
    const rows = await this.db
      .select({
        productId: productOptions.productId,
        optionId: productOptions.id,
        name: productOptions.name,
        position: productOptions.position,
        value: productOptionValues.value,
        valuePosition: productOptionValues.position,
      })
      .from(productOptions)
      .leftJoin(
        productOptionValues,
        and(
          eq(productOptionValues.productOptionId, productOptions.id),
          isNull(productOptionValues.deletedAt),
        ),
      )
      .where(
        and(
          inArray(productOptions.productId, productIds),
          isNull(productOptions.deletedAt),
        ),
      )
      .execute();

    const byOption = new Map<
      string,
      {
        productId: string;
        name: string;
        position: number;
        values: { v: string; p: number }[];
      }
    >();
    for (const r of rows) {
      const o = byOption.get(r.optionId) ?? {
        productId: r.productId,
        name: r.name,
        position: r.position ?? 0,
        values: [],
      };
      if (r.value) o.values.push({ v: r.value, p: r.valuePosition ?? 0 });
      byOption.set(r.optionId, o);
    }

    const out = new Map<string, { name: string; values: string[] }[]>();
    for (const o of [...byOption.values()].sort(
      (a, b) => a.position - b.position,
    )) {
      const list = out.get(o.productId) ?? [];
      list.push({
        name: o.name,
        values: o.values.sort((a, b) => a.p - b.p).map((x) => x.v),
      });
      out.set(o.productId, list);
    }
    return out;
  }

  /**
   * Products' options and live variants, for choosing which variants a
   * bundle item offers and which options are shared — including products
   * not yet saved into the bundle.
   */
  async describeItems(companyId: string, productIds: string[]) {
    const ids = Array.from(new Set(productIds.filter(Boolean))).slice(0, 50);
    if (!ids.length) return [];
    const variantRows = await this.db
      .select({
        id: productVariants.id,
        productId: productVariants.productId,
        title: productVariants.title,
        sku: productVariants.sku,
        option1: productVariants.option1,
        option2: productVariants.option2,
        option3: productVariants.option3,
        isActive: productVariants.isActive,
        regularPrice: productVariants.regularPrice,
        salePrice: productVariants.salePrice,
      })
      .from(productVariants)
      .where(
        and(
          eq(productVariants.companyId, companyId),
          inArray(productVariants.productId, ids),
          isNull(productVariants.deletedAt),
        ),
      )
      .execute();
    const optionsByProduct = await this.optionsFor(ids);
    const variantsByProduct = new Map<string, typeof variantRows>();
    for (const v of variantRows) {
      const list = variantsByProduct.get(v.productId) ?? [];
      list.push(v);
      variantsByProduct.set(v.productId, list);
    }
    return ids.map((productId) => ({
      productId,
      options: optionsByProduct.get(productId) ?? [],
      variants: variantsByProduct.get(productId) ?? [],
    }));
  }

  async getBundleComponents(companyId: string, bundleProductId: string) {
    await this.assertIsBundleProduct(companyId, bundleProductId);

    const [components, settings] = await Promise.all([
      this.db
        .select({
          id: bundleComponents.id,
          componentProductId: bundleComponents.componentProductId,
          choiceProductIds: bundleComponents.choiceProductIds,
          label: bundleComponents.label,
          choiceLabel: bundleComponents.choiceLabel,
          quantity: bundleComponents.quantity,
          allowedVariantIds: bundleComponents.allowedVariantIds,
          sortOrder: bundleComponents.sortOrder,
          productName: products.name,
          productSlug: products.slug,
          imageUrl: productImages.url,
        })
        .from(bundleComponents)
        .innerJoin(
          products,
          eq(products.id, bundleComponents.componentProductId),
        )
        .leftJoin(
          productImages,
          and(
            eq(productImages.companyId, products.companyId),
            eq(productImages.id, products.defaultImageId),
          ),
        )
        .where(
          and(
            eq(bundleComponents.companyId, companyId),
            eq(bundleComponents.bundleProductId, bundleProductId),
          ),
        )
        .orderBy(bundleComponents.sortOrder)
        .execute(),

      this.db.query.bundleSettings.findFirst({
        where: eq(bundleSettings.bundleProductId, bundleProductId),
      }),
    ]);

    // Each item's variants and options, so the admin can tick which
    // variants are offered and which options are shared.
    const described = new Map(
      (
        await this.describeItems(
          companyId,
          components.map((c) => c.componentProductId),
        )
      ).map((d) => [d.productId, d]),
    );

    // The products a choice item offers, for its row in the bundle form.
    const choiceIds = Array.from(
      new Set(components.flatMap((c) => c.choiceProductIds ?? [])),
    );
    const choiceRows = choiceIds.length
      ? await this.db
          .select({ id: products.id, name: products.name })
          .from(products)
          .where(
            and(
              eq(products.companyId, companyId),
              inArray(products.id, choiceIds),
            ),
          )
          .execute()
      : [];
    const nameOf = new Map(choiceRows.map((r) => [r.id, r.name]));

    const rules = bundleSettingsOf(settings);
    return {
      components: components.map((c) => ({
        ...c,
        choiceProductIds: c.choiceProductIds?.length
          ? c.choiceProductIds
          : null,
        choices: (c.choiceProductIds ?? []).map((id) => ({
          productId: id,
          name: nameOf.get(id) ?? '',
        })),
        allowedVariantIds: c.allowedVariantIds?.length
          ? c.allowedVariantIds
          : null,
        options: described.get(c.componentProductId)?.options ?? [],
        variants: described.get(c.componentProductId)?.variants ?? [],
      })),
      discountPercent: rules.discountPercent,
      priceMode: rules.priceMode,
      fixedPrice: rules.fixedPrice,
      sharedOptions: rules.sharedOptions,
    };
  }

  async setBundleComponents(
    companyId: string,
    bundleProductId: string,
    items: BundleComponentInput[],
    pricing: BundlePricingInput,
    user?: User,
    ip?: string,
  ) {
    const bundleProduct = await this.assertIsBundleProduct(
      companyId,
      bundleProductId,
    );

    if (items.length < 2) {
      throw new BadRequestException('A bundle needs at least 2 components');
    }

    const discountPercent = Number(pricing.discountPercent ?? 0);
    if (
      !Number.isFinite(discountPercent) ||
      discountPercent < 0 ||
      discountPercent > 100
    ) {
      throw new BadRequestException(
        'Discount percent must be between 0 and 100',
      );
    }

    const priceMode: 'discount' | 'fixed' =
      pricing.priceMode === 'fixed' ? 'fixed' : 'discount';
    const fixedPrice =
      priceMode === 'fixed' && pricing.fixedPrice != null
        ? Number(pricing.fixedPrice)
        : null;
    if (priceMode === 'fixed' && !(fixedPrice != null && fixedPrice > 0)) {
      throw new BadRequestException("Enter the bundle's fixed price");
    }

    // An item is one product, or a choice of products (its first is the
    // item's componentProductId). The same product can be two items.
    const choiceOf = (item: BundleComponentInput) => {
      const ids = Array.from(
        new Set((item.choiceProductIds ?? []).filter(Boolean)),
      );
      return ids.length >= 2 ? ids : null;
    };
    const productsOfItem = (item: BundleComponentInput) =>
      choiceOf(item) ?? [item.componentProductId];
    const uniqueComponentIds = new Set(items.flatMap(productsOfItem));

    if (uniqueComponentIds.has(bundleProductId)) {
      throw new BadRequestException(
        'A bundle cannot contain itself as a component.',
      );
    }

    if (items.some((i) => !Number.isFinite(i.quantity) || i.quantity < 1)) {
      throw new BadRequestException('Component quantity must be at least 1');
    }

    const componentProducts = await this.db
      .select({
        id: products.id,
        productType: products.productType,
        defaultImageId: products.defaultImageId,
      })
      .from(products)
      .where(
        and(
          eq(products.companyId, companyId),
          inArray(products.id, Array.from(uniqueComponentIds)),
        ),
      )
      .execute();

    if (componentProducts.length !== uniqueComponentIds.size) {
      throw new BadRequestException(
        'One or more bundle components were not found for this company.',
      );
    }

    if (componentProducts.some((p) => p.productType === 'bundle')) {
      throw new BadRequestException(
        'A bundle cannot contain another bundle as a component.',
      );
    }

    // Allowed variants must be live variants of their own item's products.
    const allowedByIndex = new Map<number, string[] | null>();
    const allAllowed = items.flatMap((i) => i.allowedVariantIds ?? []);
    const allowedRows = allAllowed.length
      ? await this.db
          .select({
            id: productVariants.id,
            productId: productVariants.productId,
          })
          .from(productVariants)
          .where(
            and(
              eq(productVariants.companyId, companyId),
              inArray(productVariants.id, Array.from(new Set(allAllowed))),
              isNull(productVariants.deletedAt),
            ),
          )
          .execute()
      : [];
    const productOfVariant = new Map(
      allowedRows.map((r) => [r.id, r.productId]),
    );
    items.forEach((item, index) => {
      const ids = Array.from(new Set(item.allowedVariantIds ?? []));
      if (!ids.length) {
        allowedByIndex.set(index, null);
        return;
      }
      const own = productsOfItem(item);
      if (ids.some((id) => !own.includes(productOfVariant.get(id) ?? ''))) {
        throw new BadRequestException(
          'An offered variant does not belong to its item, or was deleted.',
        );
      }
      allowedByIndex.set(index, ids);
    });

    // A shared option has to be an option on at least two of the items.
    const sharedOptions = Array.from(
      new Set(
        (pricing.sharedOptions ?? []).map(normaliseOptionName).filter(Boolean),
      ),
    );
    if (sharedOptions.length) {
      const optionsByProduct = await this.optionsFor(
        Array.from(uniqueComponentIds),
      );
      for (const key of sharedOptions) {
        // Items that have the option (any of a choice's products counts).
        const holders = items.filter((item) =>
          productsOfItem(item).some((id) =>
            (optionsByProduct.get(id) ?? []).some(
              (o) => normaliseOptionName(o.name) === key,
            ),
          ),
        ).length;
        if (holders < 2) {
          throw new BadRequestException(
            `"${key}" can only be shared when two or more items have it.`,
          );
        }
      }
    }

    await this.db.transaction(async (tx) => {
      await tx
        .delete(bundleComponents)
        .where(eq(bundleComponents.bundleProductId, bundleProductId))
        .execute();

      await tx
        .insert(bundleComponents)
        .values(
          items.map((item, index) => {
            const choice = choiceOf(item);
            return {
              companyId,
              bundleProductId,
              componentProductId: choice?.[0] ?? item.componentProductId,
              choiceProductIds: choice,
              label: item.label?.trim() || null,
              choiceLabel: choice ? item.choiceLabel?.trim() || null : null,
              quantity: item.quantity,
              allowedVariantIds: allowedByIndex.get(index) ?? null,
              sortOrder: index,
            };
          }),
        )
        .execute();

      const settingsValues = {
        discountPercent: String(discountPercent),
        priceMode,
        fixedPrice: fixedPrice != null ? fixedPrice.toFixed(2) : null,
        sharedOptions,
      };
      await tx
        .insert(bundleSettings)
        .values({ bundleProductId, ...settingsValues })
        .onConflictDoUpdate({
          target: bundleSettings.bundleProductId,
          set: { ...settingsValues, updatedAt: new Date() },
        })
        .execute();

      // Bundles don't upload their own images — borrow the first
      // component's default image so the bundle isn't a blank thumbnail,
      // same as the legacy model used to.
      if (!bundleProduct.defaultImageId) {
        const imageByProductId = new Map(
          componentProducts.map((p) => [p.id, p.defaultImageId]),
        );
        const borrowedImageId = items
          .map((i) => imageByProductId.get(i.componentProductId))
          .find((imageId): imageId is string => !!imageId);

        if (borrowedImageId) {
          await tx
            .update(products)
            .set({ defaultImageId: borrowedImageId, updatedAt: new Date() })
            .where(eq(products.id, bundleProductId))
            .execute();

          // The bundle's own variant (products.defaultVariantId isn't
          // populated for bundles — every bundle has exactly one, so look
          // it up directly, same as cart-item-mutation.service.ts does).
          await tx
            .update(productVariants)
            .set({ imageId: borrowedImageId, updatedAt: new Date() })
            .where(eq(productVariants.productId, bundleProductId))
            .execute();
        }
      }
    });

    if (user && ip) {
      await this.auditService.logAction({
        action: 'update',
        entity: 'product',
        entityId: bundleProductId,
        userId: user.id,
        ipAddress: ip,
        details: 'Updated bundle components',
        changes: {
          companyId,
          bundleProductId,
          items,
          discountPercent,
          priceMode,
          fixedPrice,
          sharedOptions,
        },
      });
    }

    return this.getBundleComponents(companyId, bundleProductId);
  }
}
