import { Module } from '@nestjs/common';
import { SupportAccessModule } from 'src/domains/support-access/support-access.module';
import { AdminSupportAccessController } from './support-access.controller';

@Module({
  imports: [SupportAccessModule],
  controllers: [AdminSupportAccessController],
})
export class AdminSupportAccessChannelModule {}
