import { Module } from '@nestjs/common';
import { CentahrModule } from 'src/domains/integration/centahr/centahr.module';
import { CentahrApiController } from './centahr/centahr-api.controller';
import { CentahrKeyGuard } from './centahr/centahr-key.guard';

/**
 * Routes other products' servers call, each behind its own key. Not for
 * browsers or apps. CentaHR first (/api/integrations/centahr).
 */
@Module({
  imports: [CentahrModule],
  controllers: [CentahrApiController],
  providers: [CentahrKeyGuard],
})
export class IntegrationsChannelModule {}
