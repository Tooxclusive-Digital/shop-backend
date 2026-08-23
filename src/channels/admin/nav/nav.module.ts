import { Module } from '@nestjs/common';
import { AdminNavModule } from 'src/domains/admin-nav/admin-nav.module';
import { NavUsageSignalsController } from './nav-usage-signals.controller';

@Module({
  imports: [AdminNavModule],
  controllers: [NavUsageSignalsController],
})
export class AdminNavChannelModule {}
