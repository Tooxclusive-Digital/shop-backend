import { Module } from '@nestjs/common';
import { AdminCategoriesModule } from './categories/categories.module';
import { AdminProductImagesModule } from './product-images/product-images.module';
import { AdminLinkedProductsModule } from './linked-products/linked-products.module';
import { AdminVariantOptionsModule } from './variant-options/variant-options.module';
import { AdminVariantsModule } from './variants/variants.module';
import { AdminProductsModule } from './products/products.module';
import { BarcodeModule } from './barcode/barcode.module';
import { AdminProductColorsModule } from './product-colors/product-colors.module';
import { AdminProductSpecsModule } from './product-specs/product-specs.module';
import { AdminOptionValueImagesModule } from './option-value-images/option-value-images.module';

@Module({
  imports: [
    AdminCategoriesModule,
    AdminProductsModule,
    AdminProductImagesModule,
    AdminLinkedProductsModule,
    AdminVariantOptionsModule,
    AdminVariantsModule,
    BarcodeModule,
    AdminProductColorsModule,
    AdminProductSpecsModule,
    AdminOptionValueImagesModule,
  ],
})
export class AdminCatalogModule {}
