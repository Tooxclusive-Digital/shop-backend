import { Module } from '@nestjs/common';
import { AwsService } from 'src/infrastructure/aws/aws.service';
import { AuditModule } from 'src/domains/audit/audit.module';
import { DealAccessService } from './deal-access.service';
import { PipelineService } from './pipeline.service';
import { DealsService } from './deals.service';
import { DealMovesService } from './deal-moves.service';
import { DealActivitiesService } from './deal-activities.service';
import { DealProductsService } from './deal-products.service';
import { DealBulkService } from './deal-bulk.service';
import { FollowUpsService } from './follow-ups.service';
import { FollowUpRemindersService } from './follow-up-reminders.service';
import { DealNotifier } from './deal-notifier.service';
import { DealPeopleService } from './deal-people.service';

@Module({
  imports: [AuditModule],
  // AwsService is provided rather than imported, like every other domain
  // module that touches S3: there is no AwsModule.
  providers: [
    DealAccessService,
    PipelineService,
    DealsService,
    DealMovesService,
    DealActivitiesService,
    DealProductsService,
    DealBulkService,
    FollowUpsService,
    FollowUpRemindersService,
    DealNotifier,
    DealPeopleService,
    AwsService,
  ],
  exports: [
    DealAccessService,
    PipelineService,
    DealsService,
    DealMovesService,
    DealActivitiesService,
    DealProductsService,
    DealBulkService,
    FollowUpsService,
    FollowUpRemindersService,
    DealNotifier,
    DealPeopleService,
  ],
})
export class PipelineModule {}
