import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, eq, inArray } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  products,
  productImages,
  productVariants,
  bundleComponents,
  bundleSettings,
} from 'src/infrastructure/drizzle/schema';
import { AuditService } from 'src/domains/audit/audit.service';
import { User } from 'src/channels/admin/common/types/user.type';

export type BundleComponentInput = {
  componentProductId: string;
  quantity: number;
};

// Admin-facing CRUD for a "premium" bundle's components + discount setting.
// Deliberately separate from the legacy `bundle_items`/`BundleAvailabilityService`
// fixed-variant model — a component here is a whole PRODUCT, so the customer
// picks its variant on the storefront, matching a Boll & Branch-style
// mix-and-match bundle. Old bundles built under the legacy model are left
// untouched; they simply have no rows here until reconfigured.
@Injectable()
export class BundleComponentsService {
  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly auditService: AuditService,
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

  async getBundleComponents(companyId: string, bundleProductId: string) {
    await this.assertIsBundleProduct(companyId, bundleProductId);

    const [components, settings] = await Promise.all([
      this.db
        .select({
          id: bundleComponents.id,
          componentProductId: bundleComponents.componentProductId,
          quantity: bundleComponents.quantity,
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

    return {
      components,
      discountPercent: Number(settings?.discountPercent ?? 0),
    };
  }

  async setBundleComponents(
    companyId: string,
    bundleProductId: string,
    items: BundleComponentInput[],
    discountPercent: number,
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

    if (
      !Number.isFinite(discountPercent) ||
      discountPercent < 0 ||
      discountPercent > 100
    ) {
      throw new BadRequestException(
        'Discount percent must be between 0 and 100',
      );
    }

    const uniqueComponentIds = new Set(items.map((i) => i.componentProductId));
    if (uniqueComponentIds.size !== items.length) {
      throw new BadRequestException(
        'A bundle cannot list the same component twice — increase its quantity instead.',
      );
    }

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

    await this.db.transaction(async (tx) => {
      await tx
        .delete(bundleComponents)
        .where(eq(bundleComponents.bundleProductId, bundleProductId))
        .execute();

      await tx
        .insert(bundleComponents)
        .values(
          items.map((item, index) => ({
            companyId,
            bundleProductId,
            componentProductId: item.componentProductId,
            quantity: item.quantity,
            sortOrder: index,
          })),
        )
        .execute();

      await tx
        .insert(bundleSettings)
        .values({
          bundleProductId,
          discountPercent: String(discountPercent),
        })
        .onConflictDoUpdate({
          target: bundleSettings.bundleProductId,
          set: {
            discountPercent: String(discountPercent),
            updatedAt: new Date(),
          },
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
        changes: { companyId, bundleProductId, items, discountPercent },
      });
    }

    return this.getBundleComponents(companyId, bundleProductId);
  }
}
