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

  // Optional on the wire, required by the current clients. It decides
  // the bookings entitlement, so a merchant who answers it gets the
  // feature they signed up for — but making it mandatory here rejected
  // every signup from an already-released app that predates the field,
  // which took registration down in production. New clients send it;
  // older ones are recorded as null and can be granted bookings later.
  @IsOptional()
  @IsIn(COMPANY_USE_CASES)
  useCase?: CompanyUseCase;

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
