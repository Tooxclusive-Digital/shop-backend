import { IsBoolean, IsEmail, IsOptional, IsString } from 'class-validator';

// External callers never supply storeId — it comes from the API key
export class ExternalCreateCustomerDto {
  @IsEmail()
  email: string;

  @IsString()
  @IsOptional()
  firstName?: string;

  @IsString()
  @IsOptional()
  lastName?: string;

  @IsString()
  @IsOptional()
  phone?: string;

  @IsBoolean()
  @IsOptional()
  marketingOptIn?: boolean;
}
