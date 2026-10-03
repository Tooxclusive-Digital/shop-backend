import { IsEmail, IsOptional, IsString, MaxLength } from 'class-validator';

export class StartCardPaymentDto {
  // Falls back to the email already on the checkout.
  @IsOptional()
  @IsEmail({}, { message: 'email must be a valid email address' })
  email?: string;

  // Where Paystack sends the shopper if its popup can't complete inline.
  @IsOptional()
  @IsString()
  @MaxLength(2048)
  callbackUrl?: string;
}
