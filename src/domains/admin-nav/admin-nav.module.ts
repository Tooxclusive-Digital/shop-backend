import { Module } from '@nestjs/common';
import { CatalogModule } from 'src/domains/catalog/catalog.module';
import { LoyaltyModule } from 'src/domains/loyalty/loyalty.module';
import { CreditModule } from 'src/domains/credits/credits.module';
import { CartModule } from 'src/domains/commerce/cart/cart.module';
import { PaymentLinksModule } from 'src/domains/billing/payment-links/payment-links.module';
import { DiscountsModule } from 'src/domains/commerce/discounts/discounts.module';
import { CampaignsModule } from 'src/domains/campaigns/campaigns.module';
import { NavUsageSignalsService } from './nav-usage-signals.service';

@Module({
  imports: [
    CatalogModule,
    LoyaltyModule,
    CreditModule,
    CartModule,
    PaymentLinksModule,
    DiscountsModule,
    CampaignsModule,
  ],
  providers: [NavUsageSignalsService],
  exports: [NavUsageSignalsService],
})
export class AdminNavModule {}
