import {
  IsBoolean,
  IsOptional,
  IsString,
  IsInt,
  Min,
  IsUUID,
  MaxLength,
} from 'class-validator';
import { Transform, Type } from 'class-transformer';

export class ListPaymentsQueryDto {
  @IsOptional()
  @IsUUID()
  storeId?: string;

  @IsOptional()
  @IsString()
  invoiceId?: string;

  @IsOptional()
  @IsString()
  orderId?: string;

  /** Order #, invoice #, reference or customer name. */
  @IsOptional()
  @IsString()
  @MaxLength(200)
  q?: string;

  /**
   * Return { rows, count, limit, offset } instead of a bare array, so a
   * table can page through every payment. Opt-in: the Expo app reads the
   * array.
   */
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  withCount?: boolean;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  limit?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  offset?: number;

  /** Only records from this location, plus those with no location. */
  @IsOptional()
  @IsUUID()
  locationId?: string;
}
