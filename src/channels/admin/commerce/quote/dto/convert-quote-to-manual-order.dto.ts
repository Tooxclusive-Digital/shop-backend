// src/features/quote/dto/convert-quote-to-manual-order.dto.ts
import { IsBoolean, IsIn, IsOptional, IsString, IsUUID } from 'class-validator';
import type { OrderDeliveryMethod } from 'src/domains/commerce/orders/input/set-order-delivery.type';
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

export class ConvertQuoteToManualOrderDto {
  @IsUUID()
  originInventoryLocationId: string;

  @IsString()
  currency: string;

  @IsString()
  @IsOptional()
  @IsIn(['stock_first', 'payment_first'])
  fulfillmentModel: 'stock_first' | 'payment_first';

  // add to CreateManualOrderDto:
  @IsOptional()
  @IsBoolean()
  skipDraft?: boolean;

  @IsOptional()
  @IsIn(SALES_CHANNELS)
  channel?: SalesChannel;

  // Keep as any for now (you can validate later with nested DTOs)
  @IsOptional()
  shippingAddress?: any;

  @IsOptional()
  billingAddress?: any;

  @IsOptional()
  @IsUUID()
  customerId?: string | null;

  /** How the order reaches the customer: Delivery, Pickup or In store. */
  @IsOptional()
  @IsIn(['shipping', 'pickup', 'in_store'])
  deliveryMethodType?: OrderDeliveryMethod;

  /** Pickup only: one of the store's pickup locations. */
  @IsOptional()
  @IsUUID()
  pickupLocationId?: string | null;
}
