import { Module } from '@nestjs/common';
import { ReviewsService } from './reviews.service';
import { ReviewRequestsService } from './review-requests.service';
import { ReviewRequestsCronService } from './review-requests-cron.service';
import { StoresService } from '../commerce/stores/stores.service';
import { AwsService } from 'src/infrastructure/aws/aws.service';
import { CompanySettingsModule } from '../company-settings/company-settings.module';
import { NotificationModule } from '../notification/notification.module';
import { CreditModule } from '../subscriptions/credits/credits.module';

@Module({
  imports: [
    // Reviews is a plugin; request emails cost credits like cart reminders.
    CompanySettingsModule,
    NotificationModule,
    CreditModule,
  ],
  providers: [
    ReviewsService,
    ReviewRequestsService,
    ReviewRequestsCronService,
    StoresService,
    AwsService,
  ],
  exports: [ReviewsService, ReviewRequestsService],
})
export class ReviewsModule {}
