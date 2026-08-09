import { IsEmail, IsString, Length } from 'class-validator';

export class VerifyBookingEmailDto {
  @IsEmail()
  guestEmail: string;

  @IsString()
  @Length(6, 6)
  code: string;
}
