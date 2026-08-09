import { IsEmail, IsOptional, IsString } from 'class-validator';

export class CancelAppointmentDto {
  @IsEmail()
  guestEmail: string;

  @IsOptional()
  @IsString()
  reason?: string;
}
