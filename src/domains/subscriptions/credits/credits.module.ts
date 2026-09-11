import { Module } from '@nestjs/common';
import { CreditService } from './credits.service';
import { CreditCronService } from './credit-cron.service';

@Module({
  providers: [CreditService, CreditCronService],
  exports: [CreditService], // ← exported so CampaignModule can inject it
})
export class CreditModule {}
