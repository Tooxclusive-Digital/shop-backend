import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsEmail,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';

/** POST /token: the OAuth code exchange, in OAuth's snake_case. */
export class CentahrTokenDto {
  @IsString()
  @MaxLength(100)
  client_id!: string;

  @IsString()
  @MaxLength(500)
  client_secret!: string;

  @IsString()
  @MaxLength(200)
  code!: string;

  @IsString()
  @MaxLength(2000)
  redirect_uri!: string;
}

/** POST /staff */
export class CentahrAddStaffDto {
  @IsString()
  @MaxLength(100)
  externalId!: string;

  @IsEmail()
  @MaxLength(255)
  email!: string;

  @IsString()
  @MaxLength(100)
  firstName!: string;

  @IsString()
  @MaxLength(100)
  lastName!: string;

  @IsString()
  @MaxLength(64)
  role!: string;

  @IsArray()
  @ArrayMaxSize(200)
  @IsUUID('all', { each: true })
  storeIds!: string[];
}

/** PATCH /staff/{userId}: any of these. */
export class CentahrChangeStaffDto {
  @IsOptional()
  @IsString()
  @MaxLength(64)
  role?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @IsUUID('all', { each: true })
  storeIds?: string[];

  @IsOptional()
  @IsString()
  @MaxLength(100)
  firstName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  lastName?: string;

  @IsOptional()
  @IsEmail()
  @MaxLength(255)
  email?: string;
}

export class CentahrLinkDto {
  // Not checked as a UUID here: one bad ID is skipped, not the batch.
  @IsString()
  @MaxLength(100)
  userId!: string;

  @ValidateIf((_o, v) => v !== null)
  @IsString()
  @MaxLength(100)
  externalId!: string | null;
}

/** POST /links */
export class CentahrLinksDto {
  @IsArray()
  @ArrayMaxSize(5000)
  @ValidateNested({ each: true })
  @Type(() => CentahrLinkDto)
  links!: CentahrLinkDto[];
}

/**
 * POST /staff/{userId}/offboard. Loose on purpose: a leaver's access must
 * end even when a field is odd. A handover that isn't an active colleague
 * falls back to the owner.
 */
export class CentahrOffboardDto {
  @IsOptional()
  @ValidateIf((_o, v) => v !== null)
  @IsString()
  @MaxLength(100)
  handoverToUserId?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  reason?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  effectiveAt?: string;
}

/** GET /figures */
export class CentahrFiguresQueryDto {
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  from!: string;

  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  to!: string;
}
