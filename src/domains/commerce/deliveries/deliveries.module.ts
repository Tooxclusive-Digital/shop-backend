import { Module } from '@nestjs/common';
import { NotificationModule } from 'src/domains/notification/notification.module';
import { SubscriptionsModule } from 'src/domains/subscriptions/subscriptions.module';
import { CompanySettingsModule } from 'src/domains/company-settings/company-settings.module';
import { StoresModule } from '../stores/stores.module';
import { DeliveriesService } from './deliveries.service';
import { DeliveriesListener } from './deliveries.listener';
import { DeliveryTrackingService } from './delivery-tracking.service';

/** Deliveries by the company's own riders (docs/deliveries/plan.md). */
@Module({
  imports: [
    NotificationModule,
    StoresModule,
    SubscriptionsModule,
    CompanySettingsModule,
  ],
  providers: [DeliveriesService, DeliveriesListener, DeliveryTrackingService],
  exports: [DeliveriesService, DeliveryTrackingService],
})
export class DeliveriesModule {}
