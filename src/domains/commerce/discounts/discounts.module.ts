import { Module } from '@nestjs/common';
import { DiscountCodesService } from './discount-codes.service';
import { DiscountValidationService } from './discount-validation.service';

@Module({
  providers: [DiscountCodesService, DiscountValidationService],
  exports: [DiscountCodesService, DiscountValidationService],
})
export class DiscountsModule {}
