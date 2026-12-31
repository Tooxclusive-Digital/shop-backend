import { Module } from '@nestjs/common';
import { JobRunsService } from './job-runs.service';

@Module({ providers: [JobRunsService], exports: [JobRunsService] })
export class JobRunsModule {}
