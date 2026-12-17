import {
  IsString,
  IsBoolean,
  IsOptional,
  IsArray,
  ValidateNested,
  IsNumber,
  IsEnum,
  IsInt,
  Min,
  MaxLength,
  IsNotEmpty,
  IsUUID,
} from 'class-validator';
import { Type } from 'class-transformer';

export class POSItemDto {
  @IsString()
  @IsNotEmpty()
  variantId!: string;

  @IsInt()
  @Min(1)
  quantity!: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  unitPrice?: number | null;
}

export class POSBundleSelectionDto {
  @IsUUID('all')
  componentProductId!: string;

  @IsUUID('all')
  variantId!: string;

  // Units of this variant per bundle; left out, a lone pick covers the
  // item's whole quantity.
  @IsOptional()
  @IsInt()
  @Min(1)
  quantity?: number | null;
}

export class POSBundleItemDto {
  @IsUUID('all')
  bundleProductId!: string;

  @IsInt()
  @Min(1)
  quantity!: number;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => POSBundleSelectionDto)
  selections!: POSBundleSelectionDto[];

  @IsOptional()
  @IsNumber()
  @Min(0)
  unitPrice?: number | null;
}

export class POSCustomItemDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  name!: string;

  @IsInt()
  @Min(1)
  quantity!: number;

  @IsNumber()
  @Min(0)
  unitPrice!: number;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  note?: string | null;
}

export class POSDiscountDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  label!: string;

  @IsNumber()
  @Min(0)
  amount!: number;
}

export class POSCustomerDto {
  @IsOptional()
  @IsString()
  @MaxLength(255)
  name?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  phone?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  email?: string | null;
}

export class POSCheckoutDto {
  @IsString()
  @IsNotEmpty()
  storeId!: string;

  @IsString()
  @IsNotEmpty()
  originInventoryLocationId!: string;

  @IsOptional()
  @IsString()
  currency?: string;

  @IsBoolean()
  applyVat!: boolean;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => POSItemDto)
  items!: POSItemDto[];

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => POSBundleItemDto)
  bundleItems?: POSBundleItemDto[];

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => POSCustomItemDto)
  customItems!: POSCustomItemDto[];

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => POSDiscountDto)
  discounts!: POSDiscountDto[];

  @IsEnum(['cash', 'pos_machine', 'bank_transfer'])
  paymentMethod!: 'cash' | 'pos_machine' | 'bank_transfer';

  @IsOptional()
  @ValidateNested()
  @Type(() => POSCustomerDto)
  customer?: POSCustomerDto | null;

  @IsOptional()
  @IsString()
  customerId?: string | null;

  @IsOptional()
  @IsInt()
  @Min(1)
  loyaltyPoints?: number;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  note?: string | null;

  /**
   * Whether stock is confirmed/reserved before the sale completes
   * (stock_first) or only checked later at dispatch (payment_first).
   * Optional and forwarded as-is to createManualOrder, which is the
   * single source of truth on who may actually use payment_first
   * (Enterprise only, same gate the manual-order form already goes
   * through) — the admin UI only shows a picker to Enterprise
   * merchants, so every other plan simply never sends this and falls
   * through to createManualOrder's stock_first default.
   */
  @IsOptional()
  @IsEnum(['stock_first', 'payment_first'])
  fulfillmentModel?: 'stock_first' | 'payment_first';

  /**
   * Applied via the same OrdersService.updateShippingFee path the
   * standalone order's shipping-fee editor uses — folded into checkout
   * so the till can set it in one call instead of a follow-up PATCH.
   */
  @IsOptional()
  @IsNumber()
  @Min(0)
  shippingFee?: number;

  /**
   * Payment First only: money taken at the counter, a deposit or the
   * whole total (major units). Omitted or 0 sends the order to its
   * invoice unpaid, as before. Stock First always takes the full total.
   */
  @IsOptional()
  @IsNumber()
  @Min(0)
  amountPaid?: number;

  /** Payment First only: hold the order's stock at the till's location. */
  @IsOptional()
  @IsBoolean()
  holdStock?: boolean;

  /**
   * Paid from the customer's store credit (major units), before the rest
   * by paymentMethod. Needs customerId; capped at what's owed, and the
   * balance is checked when it's spent (docs/store-credit/plan.md).
   */
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  storeCreditAmount?: number;

  /**
   * Cash sales: what the customer handed over (major units). Saved on the
   * cash payment with the change given, for the receipt. Ignored for other
   * methods, and when it doesn't cover the cash taken.
   */
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  cashTendered?: number | null;

  /**
   * Set only by the mobile till's offline queue — see
   * POSCheckoutInput.idempotencyKey for the full explanation. A live
   * (online) checkout omits this entirely.
   */
  @IsOptional()
  @IsUUID()
  idempotencyKey?: string | null;
}
