import { Module } from '@nestjs/common';
import { StoreCreditService } from './store-credit.service';

/** Store credit (docs/store-credit/plan.md), imported wherever payments,
 * returns or customers need it. */
@Module({
  providers: [StoreCreditService],
  exports: [StoreCreditService],
})
export class StoreCreditModule {}
