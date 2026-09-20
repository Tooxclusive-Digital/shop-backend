import { Module } from '@nestjs/common';
import { NavService } from './nav.service';
import { SubscriptionsModule } from 'src/domains/subscriptions/subscriptions.module';
import { CompanySettingsModule } from 'src/domains/company-settings/company-settings.module';
import { CatalogModule } from 'src/domains/catalog/catalog.module';
import { InventoryModule } from 'src/domains/commerce/inventory/inventory.module';

@Module({
  imports: [
    SubscriptionsModule,
    CompanySettingsModule,
    CatalogModule,
    InventoryModule,
  ],
  providers: [NavService],
  exports: [NavService],
})
export class NavModule {}
