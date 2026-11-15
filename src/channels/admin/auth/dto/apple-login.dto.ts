import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

/**
 * What Apple's JS SDK hands the browser. The name comes only the first
 * time someone authorises SalesCenta, and only here (it's not in the ID
 * token), so it's taken as given for the signup form's defaults.
 */
export class AppleLoginDto {
  @IsString()
  @MinLength(20)
  idToken: string;

  /** One-time code, exchanged for the refresh token used to revoke later. */
  @IsOptional()
  @IsString()
  @MaxLength(512)
  code?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  firstName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  lastName?: string;
}

/** "Already use SalesCenta?": connect the Apple ID in this ticket. */
export class AppleLinkDto {
  @IsString()
  @MinLength(20)
  ticket: string;
}
