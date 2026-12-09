import { Module } from '@nestjs/common';
import { DashboardAnalyticsController } from './controllers/dashboard-analytics.controller';
import { DashboardCommerceAnalyticsController } from './controllers/dashboard-commerce-analytics.controller';
import { DashboardExtendedAnalyticsController } from './controllers/dashboard-extended.controller';
import { DashboardHomeSummaryController } from './controllers/dashboard-home-summary.controller';
import { FeatureDiscoveryController } from './controllers/feature-discovery.controller';
import { AnalyticsModule } from 'src/domains/analytics/analytics.module';

@Module({
  imports: [AnalyticsModule],
  controllers: [
    DashboardAnalyticsController,
    DashboardCommerceAnalyticsController,
    DashboardExtendedAnalyticsController,
    DashboardHomeSummaryController,
    FeatureDiscoveryController,
  ],
})
export class AdminAnalyticsModule {}
