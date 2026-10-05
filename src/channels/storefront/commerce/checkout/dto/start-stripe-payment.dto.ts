import {
  IsEmail,
  IsOptional,
  IsString,
  Length,
  MaxLength,
} from 'class-validator';

export class StartStripePaymentDto {
  // Falls back to the email already on the checkout.
  @IsOptional()
  @IsEmail({}, { message: 'email must be a valid email address' })
  email?: string;

  // The currency the shopper is paying in (one the store offers).
  @IsString()
  @Length(3, 3)
  currency!: string;

  // The checkout page: Stripe sends the shopper back here, with
  // ?reference=… once paid, or without it if they cancel.
  @IsString()
  @MaxLength(2048)
  returnUrl!: string;
}
