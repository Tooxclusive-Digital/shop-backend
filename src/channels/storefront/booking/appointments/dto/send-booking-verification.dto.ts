import { IsEmail } from 'class-validator';

export class SendBookingVerificationDto {
  @IsEmail()
  guestEmail: string;
}
