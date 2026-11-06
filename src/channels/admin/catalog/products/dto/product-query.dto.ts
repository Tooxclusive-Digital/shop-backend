import {
  IsIn,
  IsOptional,
  IsString,
  IsEnum,
  IsInt,
  Min,
  IsUUID,
} from 'class-validator';
import { Type } from 'class-transformer';
import {
  productStatusEnum,
  productTypeEnum,
} from 'src/infrastructure/drizzle/schema';

export class ProductQueryDto {
  @IsOptional()
  @IsUUID()
  storeId?: string;

  @IsOptional()
  @IsString()
  search?: string;

  // 'all' is accepted alongside the real product_status enum values — it
  // means "don't filter by status", not a real status stored on any row.
  @IsOptional()
  @IsIn([...productStatusEnum.enumValues, 'all'])
  status?: (typeof productStatusEnum.enumValues)[number] | 'all';

  @IsOptional()
  @IsEnum(productTypeEnum.enumValues)
  productType?: (typeof productTypeEnum.enumValues)[number];

  @IsOptional()
  @IsIn([
    'newest',
    'oldest',
    'name_asc',
    'name_desc',
    'stock_desc',
    'stock_asc',
  ])
  sort?:
    | 'newest'
    | 'oldest'
    | 'name_asc'
    | 'name_desc'
    | 'stock_desc'
    | 'stock_asc';

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  limit?: number = 50;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  offset?: number = 0;

  @IsOptional()
  @IsString()
  categoryId?: string;

  /** Count stock at this location rather than the online-fulfilment
   *  ones (the Expo app's working location). Any UUID version: older
   *  locations predate v7 ids. */
  @IsOptional()
  @IsUUID()
  locationId?: string;

  attr?: Record<string, string | string[]>;
}
