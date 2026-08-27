// channels/channels.module.ts
import { Module } from '@nestjs/common';
import { AdminModule } from './admin/admin.module';
import { StorefrontModule } from './storefront/storefront.module';
import { ExternalModule } from './external/external.module';
import { ContentChannelModule } from './content/content.module';
import { PlatformChannelModule } from './platform/platform-channel.module';

@Module({
  imports: [
    AdminModule,
    StorefrontModule,
    ExternalModule,
    ContentChannelModule,
    PlatformChannelModule,
  ],
})
export class ChannelsModule {}
