import {
  IsString,
  IsOptional,
  IsBoolean,
  IsDateString,
  IsEmail,
} from 'class-validator';

export class UpdateGoogleCalendarDto {
  @IsOptional()
  @IsString()
  refreshToken?: string;

  @IsOptional()
  @IsEmail()
  googleAccountEmail?: string;

  @IsOptional()
  @IsString()
  googleCalendarId?: string;

  @IsOptional()
  @IsString()
  accessToken?: string;

  @IsOptional()
  @IsDateString()
  accessTokenExpiresAt?: Date | null | undefined;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsString()
  lastError?: string;
}
