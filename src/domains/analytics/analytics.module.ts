import { GeoIpService } from 'src/infrastructure/geoip/geoip.service';
import { Module } from '@nestjs/common';
import { StorefrontAnalyticsService } from './services/storefront-analytics.service';
import { DashboardAnalyticsService } from './services/dashboard-analytics.service';
import { DashboardCommerceAnalyticsService } from './services/dashboard-commerce-analytics.service';
import { DashboardHomeSummaryService } from './services/dashboard-home-summary.service';
import { FeatureDiscoveryService } from './services/feature-discovery.service';
import { StoresService } from '../commerce/stores/stores.service';
import { AwsService } from 'src/infrastructure/aws/aws.service';
import { DashboardExtendedAnalyticsService } from './services/dashboard-extended-analytics.service';
import { InvoiceModule } from '../billing/invoice/invoice.module';

@Module({
  imports: [InvoiceModule],
  providers: [
    StorefrontAnalyticsService,
    GeoIpService,
    DashboardAnalyticsService,
    DashboardCommerceAnalyticsService,
    DashboardExtendedAnalyticsService,
    DashboardHomeSummaryService,
    FeatureDiscoveryService,
    StoresService,
    AwsService,
  ],
  exports: [
    StorefrontAnalyticsService,
    GeoIpService,
    DashboardAnalyticsService,
    DashboardCommerceAnalyticsService,
    DashboardExtendedAnalyticsService,
    DashboardHomeSummaryService,
    FeatureDiscoveryService,
  ],
})
export class AnalyticsModule {}
