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
  @IsUUID('7')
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
