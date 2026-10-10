import {
  IsArray,
  IsDateString,
  IsEmail,
  IsInt,
  IsObject,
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

  // Guest's free-text response per addon id, for addons with requiresText
  // (e.g. an address for a travel fee). Validated server-side against each
  // selected addon's requiresText flag in BookingCheckoutService.start.
  @IsOptional()
  @IsObject()
  addonResponses?: Record<string, string>;
}

export class StartBookingPaymentDto extends StartBookingCheckoutDto {
  /** Where Paystack sends the guest back to, when it redirects. */
  @IsOptional()
  @IsString()
  callbackUrl?: string;
}
