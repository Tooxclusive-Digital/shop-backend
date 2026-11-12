import { Module } from '@nestjs/common';
import { StoreCreditService } from './store-credit.service';
import { NotificationModule } from 'src/domains/notification/notification.module';

/** Store credit (docs/store-credit/plan.md), imported wherever payments,
 * returns or customers need it. */
@Module({
  imports: [NotificationModule],
  providers: [StoreCreditService],
  exports: [StoreCreditService],
})
export class StoreCreditModule {}
