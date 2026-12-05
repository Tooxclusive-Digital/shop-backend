import {
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Min,
} from 'class-validator';

export class UpdateBankAccountDto {
  @IsOptional()
  @IsString()
  @Length(1, 64)
  label?: string;

  @IsOptional()
  @IsString()
  @Length(1, 128)
  bankName?: string;

  @IsOptional()
  @IsString()
  @Length(1, 128)
  accountName?: string;

  @IsOptional()
  @IsString()
  @Length(1, 64)
  accountNumber?: string;

  @IsOptional()
  @IsString()
  @Length(1, 64)
  tin?: string | null;

  @IsOptional()
  @IsInt()
  @Min(0)
  sortOrder?: number;

  @IsOptional()
  @IsUUID()
  storeId?: string | null;

  /** UK sort code / routing number. */
  @IsOptional()
  @IsString()
  @Length(0, 32)
  sortCode?: string | null;

  /** Paystack bank code — present only when picked from the bank list. */
  @IsOptional()
  @IsString()
  @Length(1, 16)
  bankCode?: string | null;

  /** Set when Paystack resolved the account and the merchant accepted the
   * name it returned. Only meaningful alongside bankCode. */
  @IsOptional()
  @IsBoolean()
  verified?: boolean;

  @IsOptional()
  @IsBoolean()
  usableForInvoice?: boolean;

  @IsOptional()
  @IsBoolean()
  usableForCheckout?: boolean;

  /** Card payments taken on the POS machine are recorded into this account. */
  @IsOptional()
  @IsBoolean()
  defaultForCard?: boolean;

  @IsOptional()
  @IsString()
  @Length(0, 1000)
  instructions?: string | null;

  @IsOptional()
  @IsBoolean()
  requireProof?: boolean;
}
