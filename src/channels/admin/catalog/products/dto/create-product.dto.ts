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
  ValidateIf,
  IsNumberString,
} from 'class-validator';
import {
  DIMENSION_UNITS,
  DimensionUnit,
} from 'src/domains/catalog/dimension-units';
import { Type } from 'class-transformer';
import {
  productStatusEnum,
  productTypeEnum,
  ProductLinkType,
} from 'src/infrastructure/drizzle/schema';
import { salesChannelEnum } from 'src/infrastructure/drizzle/schema/enum.schema';

/* -----------------------------------
 * Image DTO (S3 upload via client)
 * ----------------------------------- */
export class CreateProductImageDto {
  // ✅ preferred: server-issued S3 key (safe + validates ownership).
  // Optional because kept existing images are re-submitted by url only —
  // the service derives (and prefix-validates) the key from the url.
  @IsOptional()
  @IsString()
  key?: string;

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
export class CreateProductDto {
  @IsUUID('7')
  storeId!: string;

  @IsString()
  name!: string;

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
  // Sales channels — omit to default to every channel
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
  // ✅ Images (client-uploaded to S3)
  // -----------------------------
  // No @ArrayMaxSize here — ProductsService.createProduct enforces the
  // real cap (maxProductPhotos: 40 for variable products, 9 otherwise)
  // based on dto.productType. A flat cap here previously blocked valid
  // 25-image variable-product submissions with a generic "no more than 9" error
  // before the request ever reached that correct, productType-aware check.
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreateProductImageDto)
  images?: CreateProductImageDto[];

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
  // sku/regularPrice/salePrice also apply to bundles (their own
  // sellable price); the rest (barcode, stock, dimensions) only
  // make sense for a real physical "simple" product.
  // =====================================================

  @ValidateIf((o) => o.productType === 'simple' || o.productType === 'bundle')
  @IsOptional()
  @IsString()
  sku?: string;

  @ValidateIf((o) => o.productType === 'simple')
  @IsOptional()
  @IsString()
  barcode?: string;

  // pricing
  @ValidateIf((o) => o.productType === 'simple' || o.productType === 'bundle')
  @IsOptional()
  @IsNumberString({}, { message: 'regularPrice must be a numeric string' })
  regularPrice?: string;

  @ValidateIf((o) => o.productType === 'simple' || o.productType === 'bundle')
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
