import {
  IsString,
  IsOptional,
  IsIn,
  IsBoolean,
  IsEnum,
  IsObject,
  IsArray,
  IsUUID,
  ValidateNested,
  IsInt,
  Min,
  IsNumberString,
  ValidateIf,
} from 'class-validator';
import {
  DIMENSION_UNITS,
  DimensionUnit,
} from 'src/domains/catalog/dimension-units';
import { Type } from 'class-transformer';
import { salesChannelEnum } from 'src/infrastructure/drizzle/schema/enum.schema';
import {
  productStatusEnum,
  productTypeEnum,
  ProductLinkType,
} from 'src/infrastructure/drizzle/schema';

/* -----------------------------------
 * Image DTO (S3 client-uploaded)
 * ----------------------------------- */
export class UpdateProductImageDto {
  // ✅ preferred: server-issued S3 key. Optional because kept existing
  // images are re-submitted by url only — the service derives (and
  // prefix-validates) the key from the url.
  @IsOptional()
  @IsString()
  key?: string;

  // optional: allow url (fallback) but key should be the source of truth
  @IsOptional()
  @IsString()
  url?: string;

  @IsOptional()
  @IsString()
  altText?: string;

  @IsOptional()
  @IsString()
  fileName?: string;

  @IsOptional()
  @IsString()
  mimeType?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  position?: number;
}

/* -----------------------------------
 * Product DTO
 * ----------------------------------- */
export class UpdateProductDto {
  @IsUUID('7')
  storeId: string;

  @IsString()
  name: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsString()
  slug?: string;

  @IsOptional()
  @IsEnum(productStatusEnum.enumValues)
  status?: (typeof productStatusEnum.enumValues)[number];

  @IsOptional()
  @IsEnum(productTypeEnum.enumValues)
  productType?: (typeof productTypeEnum.enumValues)[number];

  @IsOptional()
  @IsBoolean()
  isGiftCard?: boolean;

  @IsOptional()
  @IsString()
  seoTitle?: string;

  @IsOptional()
  @IsString()
  seoDescription?: string;

  @IsOptional()
  @IsObject()
  metadata?: Record<string, any>;

  // -----------------------------
  // Categories
  // -----------------------------
  @IsOptional()
  @IsArray()
  @IsUUID('7', { each: true })
  categoryIds?: string[];

  // -----------------------------
  // Sales channels — omit to leave existing channels unchanged
  // -----------------------------
  @IsOptional()
  @IsArray()
  @IsEnum(salesChannelEnum.enumValues, { each: true })
  channels?: (typeof salesChannelEnum.enumValues)[number][];

  // -----------------------------
  // Linked products
  // -----------------------------
  @IsOptional()
  @IsObject()
  links?: Partial<Record<ProductLinkType, string[]>>;

  // -----------------------------
  // ✅ Images (client-uploaded keys) (max 9; backend enforces 1 for variable)
  // NOTE: keep as optional; if omitted => do not replace images
  // -----------------------------
  // No @ArrayMaxSize here on purpose — the DTO has no reliable way to know
  // the product's real productType on an update (dto.productType is
  // usually omitted when only images are changing), so a flat cap here
  // either blocks valid 25-image variable-product updates (the bug: was
  // hardcoded to 9) or has to guess. ProductsService.updateProduct already
  // enforces the correct cap using nextProductType, which is resolved
  // from the EXISTING DB record when dto.productType is omitted — that's
  // the only place this can be checked correctly.
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => UpdateProductImageDto)
  images?: UpdateProductImageDto[];

  // optional: which image is default (backend forces 0 for variable)
  @IsOptional()
  @IsInt()
  @Min(0)
  defaultImageIndex?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'MOQ must be an integer' })
  @Min(1, { message: 'MOQ must be at least 1' })
  moq?: number;

  // =====================================================
  // ✅ Simple product "variant" fields (top-level)
  // Only validated/used when productType === 'simple'
  // =====================================================

  @ValidateIf((o) => o.productType === 'simple')
  @IsOptional()
  @IsString()
  sku?: string;

  @ValidateIf((o) => o.productType === 'simple')
  @IsOptional()
  @IsString()
  barcode?: string;

  // pricing
  @ValidateIf((o) => o.productType === 'simple')
  @IsOptional()
  @IsNumberString({}, { message: 'regularPrice must be a numeric string' })
  regularPrice?: string;

  @ValidateIf((o) => o.productType === 'simple')
  @IsOptional()
  @IsNumberString({}, { message: 'salePrice must be a numeric string' })
  salePrice?: string;

  /** What this costs the merchant, for margin and COGS. */
  @ValidateIf((o) => o.productType === 'simple' || o.productType === 'bundle')
  @IsOptional()
  @IsNumberString({}, { message: 'costPrice must be a numeric string' })
  costPrice?: string;

  // inventory
  @ValidateIf((o) => o.productType === 'simple')
  @IsOptional()
  @IsNumberString({}, { message: 'stockQuantity must be a numeric string' })
  stockQuantity?: string;

  @ValidateIf((o) => o.productType === 'simple')
  @IsOptional()
  @IsNumberString({}, { message: 'lowStockThreshold must be a numeric string' })
  lowStockThreshold?: string;

  // dimensions
  @ValidateIf((o) => o.productType === 'simple')
  @IsOptional()
  @IsNumberString({}, { message: 'weight must be a numeric string' })
  weight?: string;

  @ValidateIf((o) => o.productType === 'simple')
  @IsOptional()
  @IsNumberString({}, { message: 'length must be a numeric string' })
  length?: string;

  @ValidateIf((o) => o.productType === 'simple')
  @IsOptional()
  @IsNumberString({}, { message: 'width must be a numeric string' })
  width?: string;

  @ValidateIf((o) => o.productType === 'simple')
  @IsOptional()
  @IsNumberString({}, { message: 'height must be a numeric string' })
  height?: string;

  // What length, width and height are in; weight is always kg.
  @IsOptional()
  @IsIn(DIMENSION_UNITS, { message: 'dimensionUnit must be cm, m, in or ft' })
  dimensionUnit?: DimensionUnit;
}
