import { Module } from '@nestjs/common';
import { ProductsService } from './services/products.service';
import { VariantsService } from './services/variants.service';
import { ProductImportService } from './import/product-import.service';
import { ProductColorsService } from './services/product-colors.service';
import { ProductSpecsService } from './services/product-specs.service';
import { OptionValueImagesService } from './services/option-value-images.service';
import { OptionsService } from './services/options.service';
import { ImagesService } from './services/images.service';
import { CategoriesService } from './services/categories.service';
import { LinkedProductsService } from './services/linked-products.service';
import { AwsService } from 'src/infrastructure/aws/aws.service';
import { InventoryStockService } from '../commerce/inventory/services/inventory-stock.service';
import { InventoryLocationsService } from '../commerce/inventory/services/inventory-locations.service';
import { ApiKeysService } from '../iam/api-keys/api-keys.service';
import { InventoryLedgerService } from '../commerce/inventory/services/inventory-ledger.service';
import { StoresService } from '../commerce/stores/stores.service';
import { ProductDiscoveryService } from './services/product-discovery.service';
import { MediaService } from '../media/media.service';
import { ProductsReportService } from 'src/domains/reports/services/products-report.service';
import { BarcodeService } from './services/barcode.service';
import { BundleAvailabilityService } from './services/bundle-availability.service';
import { BundleComponentsService } from './services/bundle-components.service';
import { InventoryAvailabilityService } from '../commerce/inventory/services/inventory-availability.service';

@Module({
  providers: [
    ProductImportService,
    ProductColorsService,
    ProductSpecsService,
    OptionValueImagesService,
    ProductsService,
    InventoryAvailabilityService,
    VariantsService,
    BarcodeService,
    OptionsService,
    ImagesService,
    CategoriesService,
    LinkedProductsService,
    AwsService,
    InventoryStockService,
    InventoryLocationsService,
    ApiKeysService,
    InventoryLedgerService,
    StoresService,
    ProductDiscoveryService,
    MediaService,
    ProductsReportService,
    BundleAvailabilityService,
    BundleComponentsService,
  ],
  exports: [
    ProductImportService,
    ProductColorsService,
    ProductSpecsService,
    OptionValueImagesService,
    ProductsService,
    BarcodeService,
    VariantsService,
    OptionsService,
    ImagesService,
    CategoriesService,
    LinkedProductsService,
    ProductDiscoveryService,
    ProductsReportService,
    BundleAvailabilityService,
    BundleComponentsService,
  ],
})
export class CatalogModule {}
