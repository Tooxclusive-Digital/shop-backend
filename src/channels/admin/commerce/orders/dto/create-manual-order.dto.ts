import {
  IsString,
  IsOptional,
  IsUUID,
  IsNotEmpty,
  IsIn,
  IsObject,
  IsBoolean,
  IsArray,
  IsInt,
  IsNumber,
  IsPositive,
  Min,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
const SALES_CHANNELS = [
  'manual',
  'pos',
  'whatsapp',
  'instagram',
  'facebook',
  'tiktok',
  'chowdeck',
  'glovo',
  'jumia',
  'konga',
  'amazon',
] as const;
type SalesChannel = (typeof SALES_CHANNELS)[number];

/** A product picked on the create page. */
export class CreateManualOrderItemDto {
  @IsUUID()
  variantId!: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  quantity!: number;

  /** Omitted: the variant's price, as when adding an item later. */
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  unitPrice?: number;
}

/** A line that isn't a product (a service, a delivery fee…). */
export class CreateManualOrderCustomItemDto {
  @IsString()
  @IsNotEmpty()
  name!: string;

  @Type(() => Number)
  @IsNumber()
  @IsPositive()
  unitPrice!: number;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  quantity!: number;

  @IsOptional()
  @IsString()
  note?: string | null;
}

export class CreateManualOrderDto {
  @IsOptional()
  @IsUUID()
  storeId?: string | null;

  @IsOptional()
  @IsUUID()
  customerId?: string | null;

  @IsString()
  @IsNotEmpty()
  currency!: string;

  /**
   * Fulfillment model
   * - payment_first: Client pays first, then you procure and fulfil. Stock is checked at fulfillment.
   * - stock_first: Stock must be available before submitting for payment.
   */
  @IsIn(['payment_first', 'stock_first'])
  fulfillmentModel!: 'payment_first' | 'stock_first';

  // add to CreateManualOrderDto:
  @IsOptional()
  @IsBoolean()
  skipDraft?: boolean;

  /**
   * Order source
   * - manual (admin backoffice)
   * - pos (in-store)
   */
  @IsOptional()
  @IsIn(SALES_CHANNELS)
  channel?: SalesChannel;

  @IsUUID()
  originInventoryLocationId!: string;

  @IsOptional()
  @IsObject()
  shippingAddress?: Record<string, any> | null;

  @IsOptional()
  @IsObject()
  billingAddress?: Record<string, any> | null;

  /** Products added on the create page, saved with the order. */
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreateManualOrderItemDto)
  items?: CreateManualOrderItemDto[];

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreateManualOrderCustomItemDto)
  customItems?: CreateManualOrderCustomItemDto[];
}
