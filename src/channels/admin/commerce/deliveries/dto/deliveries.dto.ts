import {
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  MaxLength,
  ValidateIf,
} from 'class-validator';

export class ListDeliveriesQuery {
  @IsOptional()
  @IsIn(['new', 'mine', 'riders', 'done'])
  tab?: 'new' | 'mine' | 'riders' | 'done';

  @IsOptional()
  @IsUUID()
  storeId?: string;

  @IsOptional()
  @IsUUID()
  riderId?: string;
}

/** Out for delivery. Managers may say who's taking it: a rider, or the
 * name of someone without an account. */
export class GoOutDto {
  @IsOptional()
  @IsUUID()
  riderId?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  riderName?: string | null;

  /** A courier instead of a rider (docs/deliveries/tracking.md). */
  @IsOptional()
  @IsIn(['gig', 'fez', 'redstar', 'dhl', 'other'])
  courier?: string | null;

  /** The courier's name, for Other. */
  @IsOptional()
  @IsString()
  @MaxLength(80)
  courierName?: string | null;

  /** The courier's own tracking or waybill number, if any. */
  @IsOptional()
  @IsString()
  @MaxLength(80)
  courierRef?: string | null;
}

/** Delivered without a code: a photo if the store asks for one. */
export class DeliverDto {
  @IsOptional()
  @IsString()
  @MaxLength(400)
  photoKey?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  receiverName?: string | null;
}

export class DeliverWithCodeDto {
  @IsString()
  @Matches(/^\s*\d{4}\s*$/, { message: 'The code is 4 digits.' })
  code!: string;
}

export class DeliverWithoutCodeDto {
  @IsString()
  @Length(1, 120)
  receiverName!: string;

  @IsString()
  @MaxLength(400)
  photoKey!: string;
}

export class ProofUploadDto {
  @IsOptional()
  @IsString()
  @MaxLength(200)
  fileName?: string;

  @IsString()
  @MaxLength(100)
  contentType!: string;
}

export class FailDeliveryDto {
  @IsIn(['not_home', 'wrong_address', 'refused', 'unreachable', 'other'])
  reason!: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class AssignDeliveryDto {
  /** null takes it off whoever has it. */
  @ValidateIf((_, v) => v !== null && v !== undefined)
  @IsUUID()
  riderId!: string | null;

  /** Someone without an account; wins over riderId. */
  @IsOptional()
  @IsString()
  @MaxLength(80)
  riderName?: string | null;

  /** A courier instead of a rider (docs/deliveries/tracking.md). */
  @IsOptional()
  @IsIn(['gig', 'fez', 'redstar', 'dhl', 'other'])
  courier?: string | null;

  /** The courier's name, for Other. */
  @IsOptional()
  @IsString()
  @MaxLength(80)
  courierName?: string | null;

  /** The courier's own tracking or waybill number, if any. */
  @IsOptional()
  @IsString()
  @MaxLength(80)
  courierRef?: string | null;
}

export class CancelDeliveryDto {
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}
