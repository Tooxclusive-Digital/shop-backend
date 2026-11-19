import { Type } from 'class-transformer';
import {
  IsObject,
  IsOptional,
  IsIn,
  IsString,
  IsNumber,
  IsNumberString,
  Min,
  IsInt,
  ValidateIf,
} from 'class-validator';
import {
  DIMENSION_UNITS,
  DimensionUnit,
} from 'src/domains/catalog/dimension-units';

export class UpdateVariantDto {
  // ---------- Status ----------
  @IsOptional()
  @Type(() => Boolean)
  removeSalePrice: boolean;

  // ---------- Identity ----------
  @IsOptional()
  @IsString()
  title?: string;

  @IsOptional()
  @IsString()
  sku?: string;

  @IsOptional()
  @IsString()
  barcode?: string;

  @IsOptional()
  @IsString()
  option1?: string;

  @IsOptional()
  @IsString()
  option2?: string;

  @IsOptional()
  @IsString()
  option3?: string;

  // ---------- Pricing (numeric strings) ----------
  @IsOptional()
  @IsNumberString()
  regularPrice?: string;

  @IsOptional()
  @IsNumberString()
  salePrice?: string;

  /** What this variant costs the merchant.
   *
   *  ValidateIf rather than IsOptional alone: the form clears a cost by
   *  sending null, and IsNumberString rejects null, so a clear would
   *  400. Skipping validation for null lets it through to the service,
   *  where undefined leaves the stored value alone and null clears it. */
  @ValidateIf((o) => o.costPrice !== null && o.costPrice !== undefined)
  @IsNumberString()
  costPrice?: string | null;

  // ---------- Dimensions (numeric strings) ----------
  @IsOptional()
  @IsNumberString()
  weight?: string;

  @IsOptional()
  @IsNumberString()
  length?: string;

  @IsOptional()
  @IsNumberString()
  width?: string;

  @IsOptional()
  @IsNumberString()
  height?: string;

  // What length, width and height are in; weight is always kg.
  @IsOptional()
  @IsIn(DIMENSION_UNITS, { message: 'dimensionUnit must be cm, m, in or ft' })
  dimensionUnit?: DimensionUnit;

  // ---------- Metadata ----------
  @IsOptional()
  @IsObject()
  metadata?: Record<string, unknown>;

  // ---------- Image ----------
  @IsOptional()
  @IsString()
  base64Image?: string;

  @IsOptional()
  @IsString()
  imageAltText?: string;

  @IsOptional()
  @IsString()
  imageFileName?: string;

  @IsOptional()
  @IsString()
  imageMimeType?: string;

  // ---------- Inventory ----------
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  stockQuantity?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  safetyStock?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  lowStockThreshold?: number;

  // -----------------------------
  // ✅ NEW (S3 client-uploaded)
  // -----------------------------
  @IsOptional()
  @IsString()
  imageKey?: string;

  @IsOptional()
  @IsString()
  imageUrl?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  imagePosition?: number;

  // Point this variant at an existing product-gallery image instead of
  // uploading a new one.
  @IsOptional()
  @IsString()
  existingImageId?: string;
}
