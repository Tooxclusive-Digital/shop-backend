import { Module } from '@nestjs/common';
import { AwsService } from 'src/infrastructure/aws/aws.service';
import { AdminExpensesModule } from './expenses/expenses.channel.module';
import { AdminAutomationsModule } from './automations/automations.channel.module';
import { AdminPipelineModule } from './pipeline/pipeline.channel.module';
import { AdminAuthModule } from './auth/auth.module';
import { AdminFinanceModule } from './finance/finance.module';
import { AdminBlogModule } from './blog/blog.module';
import { AdminAuditModule } from './audit/audit.module';
import { AdminSupportAccessChannelModule } from './support-access/support-access.module';
import { AdminCatalogModule } from './catalog/catalog.module';
import { AdminCommerceModule } from './commerce/commerce.module';
import { AdminCompaniesModule } from './companies/companies.module';
import { AdminCompanySettingsModule } from './company-settings/company-settings.module';
import { AdminCustomersModule } from './customers/customers.module';
import { FulfillmentModule } from './fulfillment/fulfillment.module';
import { AdminIamModule } from './iam/iam.module';
import { AdminIntegrationModule } from './integration/integration.module';
import { AdminMailModule } from './mail/mail.module';
import { AdminMediaModule } from './media/media.module';
import { AdminSetupModule } from './setup/setup.module';
import { AdminStorefrontConfigModule } from './storefront-config/storefront-config.module';
import { AdminReviewsModule } from './reviews/reviews.module';
import { GuardsModule } from './common/guards/guards.module';
import { AdminAnalyticsModule } from './analytics/analytics.module';
import { SearchController } from './search/search.controller';
import { SupportModule } from './support/support.module';
import { NotificationsModule } from './notifications/notifications.module';
import { AdminCreditsModule } from './credits/credits.module';
import { CampaignsAdminModule } from './campaigns/campaigns-admin.module';
import { AdminSubscriptionsModule } from './subscriptions/subscriptions.module';
import { AdminNavModule } from './nav/nav.module';
import { LoyaltyAdminModule } from './loyalty/loyalty-admin.module';
import { AssistantAdminModule } from './assistant/assistant-admin.module';
import { AgentAdminModule } from './agent/agent-admin.module';
import { InboxAdminModule } from './inbox/inbox-admin.module';
import { NudgesAdminModule } from './nudges/nudges-admin.module';
import { AdminSeoModule } from './seo/seo.module';
import { AdminBookingModule } from './booking/booking.module';
import { AdminReportsModule } from './reports/reports.module';

@Module({
  imports: [
    AdminReportsModule,
    GuardsModule,
    AdminAnalyticsModule,
    AdminCompanySettingsModule,
    AdminCustomersModule,
    AdminAuditModule,
    AdminSupportAccessChannelModule,
    AdminAuthModule,
    AdminFinanceModule,
    AdminBlogModule,
    AdminCatalogModule,
    AdminCommerceModule,
    AdminCompaniesModule,
    AdminExpensesModule,
    AdminPipelineModule,
    AdminAutomationsModule,
    FulfillmentModule,
    AdminIamModule,
    AdminIntegrationModule,
    AdminMailModule,
    AdminMediaModule,
    AdminSetupModule,
    AdminStorefrontConfigModule,
    AdminReviewsModule,
    SupportModule,
    NotificationsModule,
    AdminCreditsModule,
    CampaignsAdminModule,
    AdminSubscriptionsModule,
    AdminNavModule,
    LoyaltyAdminModule,
    AssistantAdminModule,
    AgentAdminModule,
    InboxAdminModule,
    NudgesAdminModule,
    AdminSeoModule,
    AdminBookingModule,
  ],
  providers: [AwsService],
  exports: [AwsService],
  controllers: [SearchController],
})
export class AdminModule {}
