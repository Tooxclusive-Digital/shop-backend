import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

export class CreateStockCountDto {
  @IsUUID()
  locationId: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  note?: string;
}

export class StockCountLineDto {
  @IsUUID()
  productVariantId: string;

  /** What was counted; null clears the item from the count. */
  @IsOptional()
  @IsInt()
  @Min(0)
  counted: number | null;
}

export class SaveStockCountLinesDto {
  @IsArray()
  @ArrayMaxSize(2000)
  @ValidateNested({ each: true })
  @Type(() => StockCountLineDto)
  lines: StockCountLineDto[];
}

/** A count made and applied in one go (the app). */
export class CountNowDto extends CreateStockCountDto {
  @IsArray()
  @ArrayMaxSize(2000)
  @ValidateNested({ each: true })
  @Type(() => StockCountLineDto)
  lines: StockCountLineDto[];
}
