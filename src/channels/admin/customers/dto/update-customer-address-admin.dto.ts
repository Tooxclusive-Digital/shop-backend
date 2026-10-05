// src/modules/customers/dto/admin/update-customer-address-admin.dto.ts
import { IsBoolean, IsOptional, IsString, MaxLength } from 'class-validator';
import { EmptyToNull } from 'src/channels/admin/common/transforms/empty-to-null';

// Optional fields can be cleared: "" arrives as null (EmptyToNull). line1,
// city and country can't be empty on an address, so they can only be changed.

export class UpdateCustomerAddressAdminDto {
  @IsOptional()
  @EmptyToNull()
  @IsString()
  @MaxLength(100)
  label?: string | null;

  @IsOptional()
  @EmptyToNull()
  @IsString()
  @MaxLength(100)
  firstName?: string | null;

  @IsOptional()
  @EmptyToNull()
  @IsString()
  @MaxLength(100)
  lastName?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  line1?: string;

  @IsOptional()
  @EmptyToNull()
  @IsString()
  @MaxLength(255)
  line2?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  city?: string;

  // Free-form: the address's country determines valid state/province
  // names client-side (country-state-city), not a fixed Nigerian enum.
  @IsOptional()
  @EmptyToNull()
  @IsString()
  @MaxLength(100)
  state?: string | null;

  @IsOptional()
  @EmptyToNull()
  @IsString()
  @MaxLength(50)
  postalCode?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  country?: string;

  @IsOptional()
  @EmptyToNull()
  @IsString()
  @MaxLength(50)
  phone?: string | null;

  @IsOptional()
  @IsBoolean()
  isDefaultBilling?: boolean;

  @IsOptional()
  @IsBoolean()
  isDefaultShipping?: boolean;

  @IsOptional()
  @EmptyToNull()
  @IsString()
  @MaxLength(200)
  addressee?: string | null; // "Procurement Manager", "Accounts Payable"

  @IsOptional()
  @EmptyToNull()
  @IsString()
  @MaxLength(200)
  companyName?: string | null; // "Acme Corporation"
}
