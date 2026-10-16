import { Module } from '@nestjs/common';
import { PipelineModule } from 'src/domains/pipeline/pipeline.module';
import { PipelineController } from './pipeline.controller';
import { DealsController } from './deals.controller';
import { FollowUpsController } from './follow-ups.controller';
import { FollowUpsEnabledGuard } from './follow-ups-enabled.guard';

@Module({
  imports: [PipelineModule],
  controllers: [PipelineController, DealsController, FollowUpsController],
  providers: [FollowUpsEnabledGuard],
})
export class AdminPipelineModule {}
