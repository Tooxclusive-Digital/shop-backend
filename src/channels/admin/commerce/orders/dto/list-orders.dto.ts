import {
  IsOptional,
  IsString,
  IsInt,
  Min,
  IsUUID,
  IsISO8601,
} from 'class-validator';
import { Type } from 'class-transformer';

export class ListOrdersDto {
  @IsUUID()
  storeId!: string;

  @IsOptional()
  @IsString()
  status?: string;

  @IsOptional()
  @IsString()
  channel?: string;

  @IsOptional()
  @IsString()
  search?: string;

  @IsOptional()
  @IsISO8601()
  fromDate?: string;

  @Type(() => Number)
  @IsOptional()
  @IsInt()
  @Min(1)
  limit?: number;

  @Type(() => Number)
  @IsOptional()
  @IsInt()
  @Min(0)
  offset?: number;

  /** Only records from this location, plus those with no location. */
  @IsOptional()
  @IsUUID()
  locationId?: string;
}
