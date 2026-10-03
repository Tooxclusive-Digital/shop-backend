import { IsIn, IsOptional, Matches } from 'class-validator';
import {
  PAYOUT_STATUSES,
  type PayoutStatus,
} from 'src/domains/billing/payment/services/paystack-payouts.service';

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export class ListPayoutsQueryDto {
  @IsOptional()
  @Matches(DAY, { message: 'from must be a date like 2026-10-01' })
  from?: string;

  @IsOptional()
  @Matches(DAY, { message: 'to must be a date like 2026-10-31' })
  to?: string;

  @IsOptional()
  @IsIn(PAYOUT_STATUSES)
  status?: PayoutStatus;
}

export class GetPayoutQueryDto {
  @Matches(DAY, { message: 'date must be the payout date, like 2026-10-05' })
  date!: string;
}
