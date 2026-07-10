import { Module } from '@nestjs/common';
import { DiscountCodesService } from './services/discount-codes.service';
import { DiscountValidationService } from './services/discount-validation.service';

@Module({
  providers: [DiscountCodesService, DiscountValidationService],
  exports: [DiscountCodesService, DiscountValidationService],
})
export class DiscountsModule {}
