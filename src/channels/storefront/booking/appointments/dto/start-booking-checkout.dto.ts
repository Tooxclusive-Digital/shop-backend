import {
  IsArray,
  IsDateString,
  IsEmail,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Min,
} from 'class-validator';

export class StartBookingCheckoutDto {
  @IsUUID('7')
  serviceId: string;

  @IsOptional()
  @IsUUID('7')
  resourceId?: string;

  @IsOptional()
  @IsUUID('7')
  customerId?: string;

  @IsString()
  guestName: string;

  @IsEmail()
  guestEmail: string;

  @IsOptional()
  @IsString()
  guestPhone?: string;

  @IsDateString()
  startAt: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  partySize?: number;

  @IsOptional()
  @IsString()
  customerNote?: string;

  @IsOptional()
  @IsArray()
  @IsUUID('7', { each: true })
  addonIds?: string[];
}
