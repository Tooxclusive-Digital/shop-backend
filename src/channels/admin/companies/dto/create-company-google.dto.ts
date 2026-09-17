import {
  COMPANY_USE_CASES,
  type CompanyUseCase,
} from 'src/domains/companies/use-case';
import {
  IsBoolean,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MinLength,
} from 'class-validator';

// Google-signup variant: identity comes from the signup ticket (verified
// Google email + name), so no email/password fields here.
export class CreateCompanyGoogleDto {
  @IsString()
  @IsNotEmpty()
  companyName: string;

  @IsString()
  @Matches(/^[a-z0-9-]+$/i, {
    message: 'Slug may only contain letters, numbers and hyphens',
  })
  slug: string;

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

  @IsString()
  @MinLength(20)
  ticket: string;

  @IsOptional()
  @IsString()
  firstName?: string;

  @IsOptional()
  @IsString()
  lastName?: string;

  @IsOptional()
  @IsBoolean()
  allowMarketingEmails?: boolean;
}
