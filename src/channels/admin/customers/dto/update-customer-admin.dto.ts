// src/modules/customers/dto/admin/update-customer-admin.dto.ts
import {
  IsBoolean,
  IsEmail,
  IsOptional,
  IsString,
  Length,
  MaxLength,
} from 'class-validator';
import { EmptyToNull } from 'src/channels/admin/common/transforms/empty-to-null';

// Optional fields can be cleared: "" arrives as null (EmptyToNull).
export class UpdateCustomerAdminDto {
  /** The name printed on invoices and quotes. Required, so never cleared. */
  @IsOptional()
  @IsString()
  @Length(1, 255)
  displayName?: string;

  /** The legal / trading name, printed under the name when it differs. */
  @IsOptional()
  @EmptyToNull()
  @IsString()
  @MaxLength(255)
  companyName?: string | null;

  /** The contact person at the customer. */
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
  @EmptyToNull()
  @IsString()
  @MaxLength(50)
  phone?: string | null;

  /**
   * Billing email used for invoices/receipts (NOT used for login).
   */
  @IsOptional()
  @EmptyToNull()
  @IsEmail()
  @MaxLength(255)
  billingEmail?: string | null;

  /**
   * Optional: tax identity (VAT/TIN/etc)
   */
  @IsOptional()
  @EmptyToNull()
  @IsString()
  @MaxLength(100)
  taxId?: string | null;

  @IsOptional()
  @IsBoolean()
  marketingOptIn?: boolean;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}
