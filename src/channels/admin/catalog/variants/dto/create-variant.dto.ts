import {
  IsString,
  IsOptional,
  IsIn,
  IsBoolean,
  IsNumber,
  IsObject,
  IsUUID,
} from 'class-validator';
import {
  DIMENSION_UNITS,
  DimensionUnit,
} from 'src/domains/catalog/dimension-units';
import { Type } from 'class-transformer';

export class CreateVariantDto {
  @IsUUID()
  storeId: string;

  @IsOptional()
  @IsString()
  title?: string;

  @IsOptional()
  @IsString()
  sku?: string;

  @IsOptional()
  @IsString()
  barcode?: string;

  // Denormalised option values
  @IsOptional()
  @IsString()
  option1?: string;

  @IsOptional()
  @IsString()
  option2?: string;

  @IsOptional()
  @IsString()
  option3?: string;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  // --- Pricing ---

  @Type(() => String)
  @IsNumber()
  regularPrice: string;

  @IsOptional()
  @Type(() => String)
  @IsNumber()
  salePrice?: string;

  /** What this variant costs the merchant. Optional — margin reporting
   *  excludes lines without one rather than assuming zero. */
  @IsOptional()
  @Type(() => String)
  @IsNumber()
  costPrice?: string;

  @IsOptional()
  @IsString()
  currency?: string; // e.g. "USD", "EUR"

  // Dimensions (decide on global units, e.g. kg / cm)
  @IsOptional()
  @Type(() => String)
  @IsNumber()
  weight?: string;

  @IsOptional()
  @Type(() => String)
  @IsNumber()
  length?: string;

  @IsOptional()
  @Type(() => String)
  @IsNumber()
  width?: string;

  @IsOptional()
  @Type(() => String)
  @IsNumber()
  height?: string;

  // What length, width and height are in; weight is always kg.
  @IsOptional()
  @IsIn(DIMENSION_UNITS, { message: 'dimensionUnit must be cm, m, in or ft' })
  dimensionUnit?: DimensionUnit;

  @IsOptional()
  @IsObject()
  metadata?: Record<string, any>;
}
