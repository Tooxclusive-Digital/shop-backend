import {
  COMPANY_USE_CASES,
  type CompanyUseCase,
} from 'src/domains/companies/use-case';
import {
  IsEmail,
  IsNotEmpty,
  IsString,
  MinLength,
  Matches,
  IsIn,
  IsOptional,
  IsBoolean,
} from 'class-validator';

export class CreateCompanyDto {
  // ---- Company Information ----
  @IsString()
  @IsNotEmpty()
  companyName: string;

  @IsString()
  @Matches(/^[a-z0-9-]+$/i, {
    message: 'Slug may only contain letters, numbers and hyphens',
  })
  slug: string; // e.g. "my-store"

  @IsString()
  @IsNotEmpty()
  country: string;

  // Required at registration: it decides the bookings entitlement, so a
  // missing value would silently leave a services merchant without the
  // feature they signed up for.
  @IsIn(COMPANY_USE_CASES)
  useCase: CompanyUseCase;

  // ---- User (Owner) Information ----
  @IsString()
  @IsNotEmpty()
  firstName: string;

  @IsString()
  @IsNotEmpty()
  lastName: string;

  @IsEmail()
  email: string;

  @IsString()
  @MinLength(8)
  password: string;

  // Confirmation dropped from the signup form: the password input has a
  // show-password toggle, which catches a typo better than asking
  // someone to type it twice — and the field sat at the point of highest
  // abandonment. Still accepted, so an older client keeps working, but
  // no longer required or compared.
  @IsOptional()
  @IsString()
  passwordConfirmation?: string;

  // ---- Optional Role override ----
  @IsString()
  role?: string; // defaults to "owner" internally

  @IsOptional()
  @IsBoolean()
  allowMarketingEmails?: boolean;
}
