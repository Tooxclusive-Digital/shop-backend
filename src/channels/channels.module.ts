// channels/channels.module.ts
import { Module } from '@nestjs/common';
import { AdminModule } from './admin/admin.module';
import { StorefrontModule } from './storefront/storefront.module';
import { ContentChannelModule } from './content/content.module';
import { PlatformChannelModule } from './platform/platform-channel.module';
import { POSChannelModule } from './pos/pos.module';
import { WebhooksChannelModule } from './webhooks/webhooks.module';
import { InternalChannelModule } from './internal/internal-channel.module';
import { IntegrationsChannelModule } from './integrations/integrations-channel.module';

@Module({
  imports: [
    AdminModule,
    StorefrontModule,
    ContentChannelModule,
    PlatformChannelModule,
    POSChannelModule,
    WebhooksChannelModule,
    InternalChannelModule,
    IntegrationsChannelModule,
  ],
})
export class ChannelsModule {}
