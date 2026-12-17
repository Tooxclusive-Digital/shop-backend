import {
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  IsInt,
  Min,
  IsUUID,
  MaxLength,
} from 'class-validator';
import { Transform, Type } from 'class-transformer';
import { paymentMethodEnum } from 'src/infrastructure/drizzle/schema/enum.schema';

const PAYMENT_METHODS = paymentMethodEnum.enumValues;
type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export class ListPaymentsQueryDto {
  @IsOptional()
  @IsUUID()
  storeId?: string;

  @IsOptional()
  @IsString()
  invoiceId?: string;

  @IsOptional()
  @IsString()
  orderId?: string;

  /** Order #, invoice #, reference or customer name. */
  @IsOptional()
  @IsString()
  @MaxLength(200)
  q?: string;

  /**
   * Return { rows, count, limit, offset } instead of a bare array, so a
   * table can page through every payment. Opt-in: the Expo app reads the
   * array.
   */
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  withCount?: boolean;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  limit?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  offset?: number;

  /** Only records from this location; none means every location. */
  @IsOptional()
  @IsUUID()
  locationId?: string;

  /**
   * Only payments made this way, one or more, comma-separated ("pos,
   * card_manual" for card). The app's Payments method filter.
   */
  @IsOptional()
  @Transform(({ value }) =>
    typeof value === 'string'
      ? value
          .split(',')
          .map((m: string) => m.trim())
          .filter(Boolean)
      : value,
  )
  @IsIn(PAYMENT_METHODS, { each: true })
  method?: PaymentMethod[];
}
