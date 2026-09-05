import { Module } from '@nestjs/common';
import { DrizzleModule } from 'src/infrastructure/drizzle/drizzle.module';
import { SupportAccessService } from './services/support-access.service';
import { SupportAccessEmailService } from 'src/domains/notification/email/services/support-access.service';
import { ResendProvider } from 'src/domains/notification/email/resend.provider';

@Module({
  imports: [DrizzleModule],
  providers: [SupportAccessService, SupportAccessEmailService, ResendProvider],
  exports: [SupportAccessService],
})
export class SupportAccessModule {}
