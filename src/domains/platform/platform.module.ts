import { Module } from '@nestjs/common';
import { CacheModule } from 'src/infrastructure/cache/cache.module';
import { AwsService } from 'src/infrastructure/aws/aws.service';
import { NotificationModule } from 'src/domains/notification/notification.module';
import { PlatformContentService } from './services/platform-content.service';
import { PlatformPostsService } from './services/platform-posts.service';
import { PlatformAuthService } from './services/platform-auth.service';
import { PlatformUploadsService } from './services/platform-uploads.service';
import { AnnouncementsService } from './services/announcements.service';
import { PlatformMerchantsService } from './services/platform-merchants.service';
import { PlatformAdminsService } from './services/platform-admins.service';
import { PlatformMetricsService } from './services/platform-metrics.service';
import { PlatformUsageService } from './services/platform-usage.service';
import { PlatformBillingService } from './services/platform-billing.service';
import { SubscriptionsModule } from 'src/domains/subscriptions/subscriptions.module';
import { CreditModule } from 'src/domains/subscriptions/credits/credits.module';
import { FxModule } from 'src/domains/fx/fx.module';
import { JobRunsModule } from 'src/infrastructure/schedule/job-runs.module';
import { PlatformHealthService } from './health/platform-health.service';
import { PlatformHealthCronService } from './health/platform-health.cron.service';
import { WorkerWatchService } from './health/worker-watch.service';
import { HealthReporterService } from './health/health-reporter.service';

/**
 * Platform-level concerns: content and admins that belong to the platform
 * itself rather than to any tenant. Split by read path, not by feature —
 * PlatformContentService serves published content publicly (via the `content`
 * channel), everything else is authoring, reached only through the guarded
 * `platform` channel.
 */
@Module({
  imports: [
    CacheModule,
    NotificationModule,
    FxModule,
    CreditModule,
    SubscriptionsModule,
    JobRunsModule,
  ],
  providers: [
    AwsService,
    PlatformContentService,
    PlatformPostsService,
    PlatformAuthService,
    PlatformUploadsService,
    AnnouncementsService,
    PlatformMerchantsService,
    PlatformAdminsService,
    PlatformMetricsService,
    PlatformUsageService,
    PlatformBillingService,
    PlatformHealthService,
    PlatformHealthCronService,
    WorkerWatchService,
    HealthReporterService,
  ],
  exports: [
    PlatformContentService,
    PlatformPostsService,
    PlatformAuthService,
    PlatformUploadsService,
    AnnouncementsService,
    PlatformMerchantsService,
    PlatformAdminsService,
    PlatformMetricsService,
    PlatformUsageService,
    PlatformBillingService,
    PlatformHealthService,
  ],
})
export class PlatformModule {}
