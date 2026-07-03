import {
  IsBoolean,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsPositive,
  IsString,
  IsUUID,
  Min,
} from 'class-validator';

export class UpsertLoyaltySettingsDto {
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @IsOptional()
  @IsInt()
  @IsPositive()
  earnRate?: number;

  @IsOptional()
  @IsInt()
  @IsPositive()
  earnAmount?: number;

  @IsOptional()
  @IsInt()
  @IsPositive()
  pointValueMinor?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  minRedemptionPoints?: number;
}

export class RedeemPointsDto {
  @IsUUID()
  customerId: string;

  @IsUUID()
  orderId: string;

  @IsInt()
  @IsPositive()
  points: number;
}

export class AdjustPointsDto {
  @IsInt()
  delta: number;

  @IsString()
  @IsNotEmpty()
  note: string;
}

export class GetLedgerDto {
  @IsOptional()
  @IsNumber()
  limit?: number;

  @IsOptional()
  @IsNumber()
  offset?: number;
}
