import { Type } from 'class-transformer';
import {
  IsDateString,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import {
  MONEY_RECEIVED_METHODS,
  type MoneyReceivedMethod,
} from 'src/domains/customers/store-credit/store-credit.service';

export class MoneyReceivedDto {
  @IsIn(MONEY_RECEIVED_METHODS)
  method!: MoneyReceivedMethod;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  reference?: string;

  /** When the money came in, if not now. */
  @IsOptional()
  @IsDateString()
  receivedAt?: string;

  /** The bank account it went into; defaults by method when left out. */
  @IsOptional()
  @IsUUID('all')
  bankAccountId?: string;
}

export class AdjustStoreCreditDto {
  @IsIn(['add', 'remove'])
  direction!: 'add' | 'remove';

  /** Major units, as typed. */
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  amount!: number;

  @IsString()
  @MinLength(1)
  @MaxLength(500)
  reason!: string;

  /** Adding only: the customer paid this and it wasn't recorded, so a
   * payment is recorded with the credit. */
  @IsOptional()
  @ValidateNested()
  @Type(() => MoneyReceivedDto)
  moneyReceived?: MoneyReceivedDto;
}
