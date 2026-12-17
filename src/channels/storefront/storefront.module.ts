import { Module } from '@nestjs/common';
import { StorefrontBlogModule } from './blog/blog.module';
import { StorefrontAnalyticsModule } from './analytics/analytics.module';
import { StorefrontFinanceModule } from './finance/finance.module';
import { StorefrontCatalogModule } from './catalog/catalog.module';
import { CommerceModule } from './commerce/commerce.module';
import { StorefrontCustomersModule } from './customers/customers.module';
import { StorefrontFulfillmentModule } from './fulfillment/fulfillment.module';
import { StorefrontIntegrationModule } from './integration/integration.module';
import { StorefrontMailModule } from './mail/mail.module';
import { StorefrontConfigModule } from './storefront-config/storefront-config.module';
import { StorefrontReviewsModule } from './reviews/reviews.module';
import { StorefrontGuardsModule } from './common/guard/storefront-global.guard';
import { StorefrontPaymentModule } from './finance/storefront-payment/payment.module';
import { StorefrontPaymentLinksModule } from './finance/payment-links/payment-links.module';
import { StorefrontBookingModule } from './booking/booking.module';
import { StorefrontChatModule } from './chat/storefront-chat.module';

@Module({
  imports: [
    StorefrontGuardsModule,
    StorefrontChatModule,
    StorefrontAnalyticsModule,
    StorefrontFinanceModule,
    StorefrontBlogModule,
    StorefrontCatalogModule,
    CommerceModule,
    StorefrontCustomersModule,
    StorefrontFulfillmentModule,
    StorefrontIntegrationModule,
    StorefrontMailModule,
    StorefrontConfigModule,
    StorefrontReviewsModule,
    StorefrontPaymentModule,
    StorefrontPaymentLinksModule,
    StorefrontBookingModule,
  ],
})
export class StorefrontModule {}
