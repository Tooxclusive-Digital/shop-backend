// src/modules/customers/dto/register-customer.dto.ts
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsEmail,
  IsOptional,
  IsString,
  Length,
  MinLength,
  ValidateNested,
  MaxLength,
} from 'class-validator';

/**
 * An address supplied while creating the customer.
 *
 * Mirrors the standalone address DTO: line1, city and country are what an
 * address needs to be usable for a delivery, and everything else is
 * optional.
 */
export class CreateCustomerAddressDto {
  @IsOptional()
  @IsString()
  label?: string;

  @IsOptional()
  @IsString()
  firstName?: string;

  @IsOptional()
  @IsString()
  lastName?: string;

  @IsOptional()
  @IsString()
  @Length(1, 200)
  addressee?: string;

  @IsOptional()
  @IsString()
  @Length(1, 200)
  companyName?: string;

  @IsString()
  @Length(1, 255)
  line1: string;

  @IsOptional()
  @IsString()
  line2?: string;

  @IsString()
  @Length(1, 120)
  city: string;

  @IsOptional()
  @IsString()
  state?: string;

  @IsOptional()
  @IsString()
  postalCode?: string;

  @IsString()
  @Length(1, 120)
  country: string;

  @IsOptional()
  @IsString()
  phone?: string;

  @IsOptional()
  @IsBoolean()
  isDefaultBilling?: boolean;

  @IsOptional()
  @IsBoolean()
  isDefaultShipping?: boolean;
}

export class RegisterCustomerDto {
  @IsEmail()
  email: string;

  @IsString()
  @MinLength(8)
  password: string;

  @IsOptional()
  @IsString()
  @Length(1, 100)
  firstName?: string;

  @IsOptional()
  @IsString()
  @Length(1, 100)
  lastName?: string;

  @IsOptional()
  @IsString()
  phone?: string;

  @IsOptional()
  @IsBoolean()
  marketingOptIn?: boolean;
}

export class CreateCustomerDto {
  @IsString()
  storeId: string;

  /** Optional: a customer can be added by name alone (a walk-in, someone
   * with no email). Without one they get no storefront login invite. */
  @IsOptional()
  @IsEmail()
  email?: string;

  /** The name printed on invoices and quotes; defaults to the contact's name, else the email. */
  @IsString()
  @IsOptional()
  @MaxLength(255)
  displayName?: string;

  /** The legal / trading name, printed under the name when it differs. */
  @IsString()
  @IsOptional()
  @MaxLength(255)
  companyName?: string;

  @IsString()
  @IsOptional()
  @MaxLength(100)
  taxId?: string;

  @IsString()
  @IsOptional()
  firstName?: string;

  @IsString()
  @IsOptional()
  lastName?: string;

  @IsString()
  @IsOptional()
  phone?: string;

  @IsBoolean()
  @IsOptional()
  marketingOptIn?: boolean;

  // Optional: sent only when the merchant filled the address in. Needs
  // both @ValidateNested and @Type, or class-validator passes the raw
  // object through unchecked.
  @IsOptional()
  @ValidateNested()
  @Type(() => CreateCustomerAddressDto)
  address?: CreateCustomerAddressDto;
}
