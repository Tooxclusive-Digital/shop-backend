import { IsEmail, IsOptional, IsString, MaxLength } from 'class-validator';

export class SendQuoteDto {
  /** Overrides the quote's Bill To email for this send only. */
  @IsOptional()
  @IsEmail()
  @MaxLength(255)
  toEmail?: string;

  /** A note shown above the quote in the email. */
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  message?: string;
}
