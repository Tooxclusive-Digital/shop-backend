import {
  IsBoolean,
  IsOptional,
  IsString,
  IsUUID,
  Length,
} from 'class-validator';

export class CreateLocationDto {
  @IsUUID()
  storeId!: string;

  @IsString()
  @Length(1, 255)
  name: string;

  @IsOptional()
  @IsString()
  @Length(1, 50)
  code?: string;

  @IsString()
  @Length(1, 50)
  type: string; // "warehouse" | "store" | "dropship" | etc.

  @IsOptional()
  @IsString()
  addressLine1?: string;

  @IsOptional()
  @IsString()
  addressLine2?: string;

  @IsOptional()
  @IsString()
  city?: string;

  // Free-form: the location's country determines valid state/province
  // names client-side (country-state-city), not a fixed Nigerian enum.
  @IsOptional()
  @IsString()
  @Length(0, 100)
  region?: string;

  @IsOptional()
  @IsString()
  postalCode?: string;

  @IsOptional()
  @IsString()
  country?: string;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsBoolean()
  isDefault?: boolean;

  // Left out: on for a warehouse, off for anything else.
  @IsOptional()
  @IsBoolean()
  fulfillsOnlineOrders?: boolean;
}
