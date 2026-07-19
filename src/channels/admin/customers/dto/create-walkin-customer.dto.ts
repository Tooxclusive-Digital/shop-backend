import { IsEmail, IsOptional, IsString, Length } from 'class-validator';

export class CreateWalkInCustomerDto {
  @IsString()
  storeId: string;

  @IsString()
  @Length(1, 100)
  firstName: string;

  @IsOptional()
  @IsString()
  @Length(1, 100)
  lastName?: string;

  @IsOptional()
  @IsString()
  @Length(3, 50)
  phone?: string;

  @IsOptional()
  @IsEmail()
  email?: string;
}
