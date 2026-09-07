import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsDateString,
  IsInt,
  IsNumberString,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Min,
  ValidateIf,
} from 'class-validator';

export class CreateExpenseCategoryDto {
  @IsString()
  @Length(1, 64)
  name!: string;
}

export class UpdateExpenseCategoryDto {
  @IsOptional()
  @IsString()
  @Length(1, 64)
  name?: string;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class CreateSupplierDto {
  @IsString()
  @Length(1, 128)
  name!: string;
}

export class UpdateSupplierDto {
  @IsOptional()
  @IsString()
  @Length(1, 128)
  name?: string;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class CreateExpenseDto {
  @IsOptional()
  @IsUUID('7')
  storeId?: string | null;

  /** Date only — the day it was spent. */
  @IsDateString()
  spentAt!: string;

  @IsNumberString({}, { message: 'amount must be a numeric string' })
  amount!: string;

  @IsOptional()
  @IsString()
  currency?: string;

  @IsUUID('7')
  categoryId!: string;

  /** Null clears it, so validation is skipped for null rather than
   *  rejecting a deliberate removal. */
  @ValidateIf((o) => o.supplierId !== null && o.supplierId !== undefined)
  @IsUUID('7')
  supplierId?: string | null;

  @IsOptional()
  @IsString()
  @Length(0, 500)
  note?: string | null;

  @IsOptional()
  @IsString()
  receiptKey?: string | null;
}

export class UpdateExpenseDto {
  @IsOptional()
  @IsUUID('7')
  storeId?: string | null;

  @IsOptional()
  @IsDateString()
  spentAt?: string;

  @IsOptional()
  @IsNumberString({}, { message: 'amount must be a numeric string' })
  amount?: string;

  @IsOptional()
  @IsString()
  currency?: string;

  @IsOptional()
  @IsUUID('7')
  categoryId?: string;

  @ValidateIf((o) => o.supplierId !== null && o.supplierId !== undefined)
  @IsUUID('7')
  supplierId?: string | null;

  @IsOptional()
  @IsString()
  @Length(0, 500)
  note?: string | null;

  @IsOptional()
  @IsString()
  receiptKey?: string | null;
}

export class ListExpensesQueryDto {
  @IsOptional()
  @IsDateString()
  from?: string;

  @IsOptional()
  @IsDateString()
  to?: string;

  @IsOptional()
  @IsUUID('7')
  categoryId?: string;

  @IsOptional()
  @IsUUID('7')
  supplierId?: string;

  @IsOptional()
  @IsUUID('7')
  storeId?: string;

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
}
