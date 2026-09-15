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

  // Required at registration: it decides the bookings entitlement, so a
  // missing value would silently leave a services merchant without the
  // feature they signed up for.
  @IsIn(COMPANY_USE_CASES)
  useCase: CompanyUseCase;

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
