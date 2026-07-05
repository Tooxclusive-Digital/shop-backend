import {
  ArrayMinSize,
  IsArray,
  IsInt,
  IsNumber,
  IsUUID,
  Max,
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
}
