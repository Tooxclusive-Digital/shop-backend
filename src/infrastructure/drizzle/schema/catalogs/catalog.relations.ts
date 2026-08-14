// src/db/schema/catalog/catalog.relations.ts
import { relations } from 'drizzle-orm';

import { products } from './products.schema';
import { productVariants } from './variants.schema';
import { productOptions, productOptionValues } from './options.schema';
import { productImages } from './images.schema';
import { productVariantOptionValues } from './variant-option-values.schema';
import { categories, productCategories } from './categories.schema';
import { bundleItems } from './bundle-items.schema';
import { bundleComponents } from './bundle-components.schema';
import { bundleSettings } from './bundle-settings.schema';

// Products --------------------------------------------------------------------
export const productsRelations = relations(products, ({ one, many }) => ({
  variants: many(productVariants),
  options: many(productOptions),
  images: many(productImages),
  productCategories: many(productCategories),

  // Only populated when product_type = 'bundle'
  bundleItems: many(bundleItems),
  bundleComponents: many(bundleComponents),
  bundleSettings: one(bundleSettings, {
    fields: [products.id],
    references: [bundleSettings.bundleProductId],
  }),

  defaultImage: one(productImages, {
    fields: [products.defaultImageId],
    references: [productImages.id],
  }),

  // Optional convenience: default variant for the product
  defaultVariant: one(productVariants, {
    fields: [products.defaultVariantId],
    references: [productVariants.id],
  }),
}));

// Product Variants -----------------------------------------------------------

export const productVariantsRelations = relations(
  productVariants,
  ({ one, many }) => ({
    product: one(products, {
      fields: [productVariants.productId],
      references: [products.id],
    }),

    // ✅ one image per variant (via imageId)
    image: one(productImages, {
      fields: [productVariants.imageId],
      references: [productImages.id],
    }),

    // Which option values (e.g. "Bath", "White") this variant is made of
    // — lets a variant with no direct image fall back to whatever's
    // attached to its option values.
    optionValues: many(productVariantOptionValues),
  }),
);

// Product Options & Option Values -------------------------------------------

export const productOptionsRelations = relations(
  productOptions,
  ({ one, many }) => ({
    product: one(products, {
      fields: [productOptions.productId],
      references: [products.id],
    }),
    values: many(productOptionValues),
  }),
);

export const productOptionValuesRelations = relations(
  productOptionValues,
  ({ one, many }) => ({
    option: one(productOptions, {
      fields: [productOptionValues.productOptionId],
      references: [productOptions.id],
    }),
    image: one(productImages, {
      fields: [productOptionValues.id],
      references: [productImages.optionValueId],
    }),
    variants: many(productVariantOptionValues),
  }),
);

// Product Images -------------------------------------------------------------

export const productImagesRelations = relations(productImages, ({ one }) => ({
  product: one(products, {
    fields: [productImages.productId],
    references: [products.id],
  }),
  variant: one(productVariants, {
    fields: [productImages.variantId],
    references: [productVariants.id],
  }),
  optionValue: one(productOptionValues, {
    fields: [productImages.optionValueId],
    references: [productOptionValues.id],
  }),
}));

// Product Variant <-> Option Value junction -----------------------------------

export const productVariantOptionValuesRelations = relations(
  productVariantOptionValues,
  ({ one }) => ({
    variant: one(productVariants, {
      fields: [productVariantOptionValues.variantId],
      references: [productVariants.id],
    }),
    optionValue: one(productOptionValues, {
      fields: [productVariantOptionValues.optionValueId],
      references: [productOptionValues.id],
    }),
  }),
);

// Categories & Product-Categories -------------------------------------------

export const categoriesRelations = relations(categories, ({ one, many }) => ({
  parent: one(categories, {
    fields: [categories.parentId],
    references: [categories.id],
    relationName: 'parent',
  }),
  children: many(categories, {
    relationName: 'parent',
  }),
  productCategories: many(productCategories),
}));

export const productCategoriesRelations = relations(
  productCategories,
  ({ one }) => ({
    product: one(products, {
      fields: [productCategories.productId],
      references: [products.id],
    }),
    category: one(categories, {
      fields: [productCategories.categoryId],
      references: [categories.id],
    }),
  }),
);

// Bundle Items ----------------------------------------------------------------

export const bundleItemsRelations = relations(bundleItems, ({ one }) => ({
  bundleProduct: one(products, {
    fields: [bundleItems.bundleProductId],
    references: [products.id],
  }),
  componentVariant: one(productVariants, {
    fields: [bundleItems.componentVariantId],
    references: [productVariants.id],
  }),
}));
