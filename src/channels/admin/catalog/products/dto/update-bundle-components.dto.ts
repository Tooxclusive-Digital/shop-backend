import {
  ArrayMinSize,
  IsArray,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';

export class BundleComponentDto {
  // Any version, like the ids below: products imported by SQL before ids
  // moved to UUIDv7 (LSA Home's 41 bedding sets) have v4 ids, and a bundle
  // holding one could never be saved.
  @IsUUID('all')
  componentProductId!: string;

  @Type(() => Number)
  @IsInt({ message: 'quantity must be an integer' })
  @Min(1, { message: 'quantity must be at least 1' })
  quantity!: number;

  // The variants shoppers may pick for this item. Left out or null offers
  // every active variant, including ones added later.
  @IsOptional()
  @IsArray()
  @IsUUID('all', { each: true })
  allowedVariantIds?: string[] | null;

  // Two or more products: shoppers pick one of them for this item ("any
  // Archipelago jar candle"). componentProductId is then the first.
  @IsOptional()
  @IsArray()
  @IsUUID('all', { each: true })
  choiceProductIds?: string[] | null;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  label?: string | null;

  // The name of the pick between the products, e.g. "Scent".
  @IsOptional()
  @IsString()
  @MaxLength(60)
  choiceLabel?: string | null;
}

export class UpdateBundleComponentsDto {
  @IsArray()
  @ArrayMinSize(2, { message: 'A bundle needs at least 2 components' })
  @ValidateNested({ each: true })
  @Type(() => BundleComponentDto)
  items!: BundleComponentDto[];

  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(100)
  discountPercent!: number;

  @IsOptional()
  @IsIn(['discount', 'fixed'])
  priceMode?: 'discount' | 'fixed';

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  fixedPrice?: number | null;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @MaxLength(100, { each: true })
  sharedOptions?: string[];
}
