// channels/channels.module.ts
import { Module } from '@nestjs/common';
import { AdminModule } from './admin/admin.module';
import { StorefrontModule } from './storefront/storefront.module';
import { ExternalModule } from './external/external.module';
import { ContentChannelModule } from './content/content.module';

@Module({
  imports: [
    AdminModule,
    StorefrontModule,
    ExternalModule,
    ContentChannelModule,
  ],
})
export class ChannelsModule {}
