import {
  IsDateString,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
} from 'class-validator';

/**
 * Filters for running a report on screen or exporting it.
 *
 * Dates arrive already resolved: the client's picker knows what "last
 * month" means, so it sends explicit bounds rather than a preset name
 * the backend would have to agree about separately. `preset` is accepted
 * only so the client can echo its own label back without a 400.
 */
export class ReportQueryDto {
  @IsOptional()
  @IsDateString()
  from?: string;

  @IsOptional()
  @IsDateString()
  to?: string;

  @IsOptional()
  @IsString()
  preset?: string;

  @IsOptional()
  @IsIn(['csv', 'excel'])
  format?: 'csv' | 'excel';

  @IsOptional()
  @IsUUID()
  storeId?: string;

  @IsOptional()
  @IsUUID()
  customerId?: string;

  @IsOptional()
  @IsUUID()
  locationId?: string;
}
