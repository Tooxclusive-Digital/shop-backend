import { IsOptional, Matches } from 'class-validator';

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export class WalletQueryDto {
  @IsOptional()
  @Matches(DAY, { message: 'from must be a date like 2026-10-01' })
  from?: string;

  @IsOptional()
  @Matches(DAY, { message: 'to must be a date like 2026-10-31' })
  to?: string;
}
