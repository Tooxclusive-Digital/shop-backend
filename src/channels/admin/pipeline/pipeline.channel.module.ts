import { Module } from '@nestjs/common';
import { PipelineModule } from 'src/domains/pipeline/pipeline.module';
import { PipelineController } from './pipeline.controller';
import { DealsController } from './deals.controller';
import { FollowUpsEnabledGuard } from './follow-ups-enabled.guard';

@Module({
  imports: [PipelineModule],
  controllers: [PipelineController, DealsController],
  providers: [FollowUpsEnabledGuard],
})
export class AdminPipelineModule {}
