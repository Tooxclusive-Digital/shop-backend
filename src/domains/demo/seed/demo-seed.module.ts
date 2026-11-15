import { Module } from '@nestjs/common';
import { AwsService } from 'src/infrastructure/aws/aws.service';
import { CompaniesModule } from 'src/domains/companies/companies.module';
import { SetupModule } from 'src/domains/setup/setup.module';
import { SubscriptionsModule } from 'src/domains/subscriptions/subscriptions.module';
import { CatalogModule } from 'src/domains/catalog/catalog.module';
import { InventoryModule } from 'src/domains/commerce/inventory/inventory.module';
import { DemoSeedService } from './demo-seed.service';
import { DemoResetService } from './demo-reset.service';

/** Builds and nightly rebuilds the public demo store (docs/demo/plan.md). */
@Module({
  imports: [
    CompaniesModule,
    SetupModule,
    SubscriptionsModule,
    CatalogModule,
    InventoryModule,
  ],
  providers: [DemoSeedService, DemoResetService, AwsService],
  exports: [DemoResetService],
})
export class DemoSeedModule {}
