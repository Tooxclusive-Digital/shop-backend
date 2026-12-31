import { Module } from '@nestjs/common';
import { PlatformModule } from 'src/domains/platform/platform.module';
import { SupportAccessModule } from 'src/domains/support-access/support-access.module';
import { PlatformController } from './platform.controller';
import { PlatformSupportAccessController } from './support-access.controller';
import { PublicSupportAccessController } from './public-support-access.controller';
import { PlatformWalletController } from './platform-wallet.controller';
import { PlatformStoresController } from './platform-stores.controller';
import { PlatformMerchantsController } from './platform-merchants.controller';
import { PlatformAdminsController } from './platform-admins.controller';
import { PlatformMetricsController } from './platform-metrics.controller';
import { PlatformBillingController } from './platform-billing.controller';
import { PlatformHealthController } from './platform-health.controller';

@Module({
  imports: [PlatformModule, SupportAccessModule],
  controllers: [
    PlatformController,
    PlatformWalletController,
    PlatformStoresController,
    PlatformMerchantsController,
    PlatformAdminsController,
    PlatformMetricsController,
    PlatformBillingController,
    PlatformHealthController,
    PlatformSupportAccessController,
    // Unauthenticated (the merchant's consent link) but lives here
    // because it is the other half of the same feature — splitting it
    // into its own channel for one controller would hide that.
    PublicSupportAccessController,
  ],
})
export class PlatformChannelModule {}
