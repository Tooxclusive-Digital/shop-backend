// dto/process-return.dto.ts
import {
  IsArray,
  IsEnum,
  IsIn,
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

  /** 'store_credit' keeps the line's value as the customer's store
   * credit instead of giving the money back. */
  @IsEnum(['refund', 'exchange', 'store_credit', 'none'])
  resolution!: 'refund' | 'exchange' | 'store_credit' | 'none';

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

  /** An exchange that costs less than what came back: the rest goes on
   * the customer's store credit (default) or back as a refund. */
  @IsOptional()
  @IsIn(['store_credit', 'refund'])
  exchangeRemainder?: 'store_credit' | 'refund';

  /** Where an exchange's replacement ships from. Left out: a location
   * that has it in stock. */
  @IsOptional()
  @IsUUID()
  exchangeLocationId?: string;
}

/** The replacements picked on Process return, to see where they're in
 * stock before confirming. */
export class ExchangeStockDto {
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ExchangeSelectionDto)
  items!: ExchangeSelectionDto[];
}
