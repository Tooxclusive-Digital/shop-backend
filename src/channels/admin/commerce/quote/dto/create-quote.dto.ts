// src/features/quote/dto/create-quote.dto.ts
import {
  IsArray,
  IsEmail,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Min,
  ValidateNested,
  IsObject,
} from 'class-validator';
import { Transform, Type } from 'class-transformer';

class CreateQuoteItemDto {
  @IsOptional()
  @IsUUID()
  productId?: string;

  @IsOptional()
  @IsUUID()
  variantId?: string;

  // snapshot fields
  @IsString()
  name: string;

  @IsOptional()
  @IsString()
  variantLabel?: string;

  @IsOptional()
  @IsObject()
  attributes?: Record<string, string | null>;

  @IsOptional()
  @IsString()
  imageUrl?: string;

  @IsInt()
  @Min(1)
  quantity: number;

  // A custom line's price, in whole currency units, as
  // POST :quoteId/custom-items takes it. Catalogue lines ignore it and
  // take their product's price.
  @IsOptional()
  @IsInt()
  @Min(0)
  unitPrice?: number;
}

export class CreateQuoteDto {
  @IsOptional()
  @IsUUID()
  storeId: string;

  // Optional link to an existing customer record — independent of the
  // free-text fields below, which stay authoritative regardless.
  @IsOptional()
  @IsUUID()
  customerId?: string;

  // Optional: a customer doesn't need an email. A blank field counts as
  // none rather than an invalid address.
  @Transform(({ value }) =>
    typeof value === 'string' && !value.trim() ? undefined : value,
  )
  @IsOptional()
  @IsEmail()
  customerEmail?: string;

  @IsOptional()
  @IsString()
  customerNote?: string;

  @IsOptional()
  @IsString()
  customerName?: string;

  @IsOptional()
  @IsString()
  paymentTerms?: string;

  @IsOptional()
  @IsString()
  status?: string;

  // Optional metadata (utm, referrer, user-agent, etc.)
  @IsOptional()
  @IsObject()
  meta?: Record<string, unknown>;

  // Optional TTL / expiry
  @IsOptional()
  @Type(() => Date)
  expiresAt?: Date;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreateQuoteItemDto)
  items: CreateQuoteItemDto[];
}
