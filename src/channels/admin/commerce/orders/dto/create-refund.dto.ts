// dto/create-refund.dto.ts
import {
  IsArray,
  IsBoolean,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Min,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';

export class RefundLineItemDto {
  @IsUUID()
  orderItemId!: string;

  @IsInt()
  @Min(1)
  quantity!: number;

  /** Defaults true in the service — the common case is the item came
   * back sellable. Set false for damaged/discarded goods. */
  @IsOptional()
  @IsBoolean()
  restock?: boolean;
}

export class CreateRefundDto {
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => RefundLineItemDto)
  items!: RefundLineItemDto[];

  @IsString()
  @IsNotEmpty()
  reason!: string;

  @IsOptional()
  @IsString()
  note?: string;

  @IsOptional()
  @IsUUID()
  paymentId?: string;

  /** Required if any line in `items` has restock true (or omitted,
   * since it defaults true) — enforced in RefundsService, not here,
   * since it depends on the other fields. */
  @IsOptional()
  @IsUUID()
  restockLocationId?: string;
}
