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
  // Bare @IsUUID, matching every other storeId in the codebase. Pinning
  // v7 here would reject a store seeded or imported with a v4 id on this
  // endpoint alone, while the rest of the app accepted it.
  @IsUUID()
  storeId?: string | null;

  /** Date only — the day it was spent. */
  @IsDateString()
  spentAt!: string;

  // The span a prepaid payment covers. Sent as null to clear, so
  // @ValidateIf rather than @IsOptional, which would also skip null and
  // leave a merchant unable to turn a prepaid expense back into a
  // one-off.
  @ValidateIf((o) => o.coversFrom !== null && o.coversFrom !== undefined)
  @IsDateString()
  coversFrom?: string | null;

  @ValidateIf((o) => o.coversTo !== null && o.coversTo !== undefined)
  @IsDateString()
  coversTo?: string | null;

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
  @ValidateIf((o) => o.coversFrom !== null && o.coversFrom !== undefined)
  @IsDateString()
  coversFrom?: string | null;

  @ValidateIf((o) => o.coversTo !== null && o.coversTo !== undefined)
  @IsDateString()
  coversTo?: string | null;

  @IsOptional()
  // Bare @IsUUID, matching every other storeId in the codebase. Pinning
  // v7 here would reject a store seeded or imported with a v4 id on this
  // endpoint alone, while the rest of the app accepted it.
  @IsUUID()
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
  @IsUUID()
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
