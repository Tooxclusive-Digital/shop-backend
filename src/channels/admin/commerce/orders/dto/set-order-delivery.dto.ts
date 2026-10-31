import {
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
} from 'class-validator';
import type { OrderDeliveryMethod } from 'src/domains/commerce/orders/input/set-order-delivery.type';

export class SetOrderDeliveryDto {
  @IsIn(['shipping', 'pickup', 'in_store'])
  type!: OrderDeliveryMethod;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  methodLabel?: string | null;

  @IsOptional()
  @IsUUID()
  pickupLocationId?: string | null;

  @IsOptional()
  @IsNumber()
  @Min(0)
  fee?: number;
}
