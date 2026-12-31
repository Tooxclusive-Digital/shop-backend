import { Module } from '@nestjs/common';
import { AiServiceModule } from 'src/infrastructure/ai-service/ai-service.module';
import { CompanySettingsModule } from 'src/domains/company-settings/company-settings.module';
import { StoresModule } from 'src/domains/commerce/stores/stores.module';
import { OrdersModule } from 'src/domains/commerce/orders/orders.module';
import { PublicInvoicesModule } from 'src/domains/finance/public-invoices/public-invoices.module';
import { NotificationModule } from 'src/domains/notification/notification.module';
import { PipelineModule } from 'src/domains/pipeline/pipeline.module';
import { ReviewsModule } from 'src/domains/reviews/reviews.module';
import { CreditModule } from 'src/domains/subscriptions/credits/credits.module';
import { AutomationSettingsModule } from './automation-settings.module';
import { AutomationLogService } from './automation-log.service';
import { AutomationQueueService } from './automation-queue.service';
import { AutomationSenderService } from './automation-sender.service';
import { AutomationSweepService } from './automation-sweep.service';
import { AutomationsService } from './automations.service';

/**
 * What SalesCenta does by itself for a store, and what it puts in front
 * of a person. The pipeline reads the settings from
 * AutomationSettingsModule, so nothing here is a circle.
 */
@Module({
  imports: [
    AutomationSettingsModule,
    AiServiceModule,
    CompanySettingsModule,
    CreditModule,
    NotificationModule,
    OrdersModule,
    PipelineModule,
    PublicInvoicesModule,
    ReviewsModule,
    StoresModule,
  ],
  providers: [
    AutomationQueueService,
    AutomationSenderService,
    AutomationLogService,
    AutomationSweepService,
    AutomationsService,
  ],
  exports: [AutomationsService],
})
export class AutomationsModule {}
