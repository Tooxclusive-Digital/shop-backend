import {
  IsString,
  IsOptional,
  IsInt,
  IsArray,
  ValidateNested,
  ArrayMaxSize,
  MaxLength,
  MinLength,
  Min,
} from 'class-validator';
import { Type } from 'class-transformer';

export class ProductSpecDto {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  group?: string | null;

  // Derived from the label when omitted.
  @IsOptional()
  @IsString()
  @MaxLength(100)
  key?: string;

  @IsString()
  @MinLength(1)
  @MaxLength(255)
  label: string;

  @IsString()
  @MinLength(1)
  value: string;

  @IsOptional()
  @IsString()
  @MaxLength(32)
  unit?: string | null;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  position?: number;
}

export class ReplaceProductSpecsDto {
  @IsArray()
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => ProductSpecDto)
  specs: ProductSpecDto[];
}
