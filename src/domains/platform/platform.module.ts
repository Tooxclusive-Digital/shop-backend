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

/**
 * Platform-level concerns: content and admins that belong to the platform
 * itself rather than to any tenant. Split by read path, not by feature —
 * PlatformContentService serves published content publicly (via the `content`
 * channel), everything else is authoring, reached only through the guarded
 * `platform` channel.
 */
@Module({
  imports: [CacheModule, NotificationModule],
  providers: [
    AwsService,
    PlatformContentService,
    PlatformPostsService,
    PlatformAuthService,
    PlatformUploadsService,
    AnnouncementsService,
    PlatformMerchantsService,
  ],
  exports: [
    PlatformContentService,
    PlatformPostsService,
    PlatformAuthService,
    PlatformUploadsService,
    AnnouncementsService,
    PlatformMerchantsService,
  ],
})
export class PlatformModule {}
