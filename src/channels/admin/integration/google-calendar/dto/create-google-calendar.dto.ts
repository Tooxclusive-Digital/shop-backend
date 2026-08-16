import {
  IsString,
  IsOptional,
  IsBoolean,
  IsDateString,
  IsNotEmpty,
  IsEmail,
} from 'class-validator';

export class CreateGoogleCalendarDto {
  @IsString()
  @IsNotEmpty()
  refreshToken: string;

  @IsOptional()
  @IsEmail()
  googleAccountEmail?: string;

  @IsOptional()
  @IsString()
  googleCalendarId?: string;

  // Optional: if you temporarily store access token
  @IsOptional()
  @IsString()
  accessToken?: string;

  @IsOptional()
  @IsDateString()
  accessTokenExpiresAt?: Date | null | undefined;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}
