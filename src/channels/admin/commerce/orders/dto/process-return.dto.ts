// dto/process-return.dto.ts
import {
  IsArray,
  IsEnum,
  IsInt,
  IsOptional,
  IsUUID,
  Min,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';

export class ExchangeSelectionDto {
  @IsUUID()
  variantId!: string;

  @IsInt()
  @Min(1)
  quantity!: number;
}

export class ProcessReturnLineItemDto {
  @IsUUID()
  returnItemId!: string;

  @IsEnum(['restocked', 'missing', 'discarded', 'other'])
  disposition!: 'restocked' | 'missing' | 'discarded' | 'other';

  /** Required when disposition is "restocked". */
  @IsOptional()
  @IsUUID()
  restockLocationId?: string;

  @IsEnum(['refund', 'exchange', 'none'])
  resolution!: 'refund' | 'exchange' | 'none';

  /** Required when resolution is "exchange" — what the customer gets
   * instead of the returned item. */
  @IsOptional()
  @ValidateNested()
  @Type(() => ExchangeSelectionDto)
  exchange?: ExchangeSelectionDto;
}

export class ProcessReturnDto {
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ProcessReturnLineItemDto)
  items!: ProcessReturnLineItemDto[];
}
