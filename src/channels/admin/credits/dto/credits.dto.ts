import { IsString, IsOptional, IsIn, Min } from 'class-validator';
import { Type } from 'class-transformer';

export class GetTransactionsDto {
  @IsString()
  @IsOptional()
  @IsIn(['email', 'sms'])
  channel?: 'email' | 'sms';

  @IsOptional()
  @Type(() => Number)
  @Min(1)
  limit?: number;

  @IsOptional()
  @Type(() => Number)
  @Min(0)
  offset?: number;
}
