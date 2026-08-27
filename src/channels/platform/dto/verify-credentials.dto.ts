import { IsEmail, IsNotEmpty, IsString } from 'class-validator';

export class VerifyCredentialsDto {
  @IsEmail()
  email: string;

  @IsString()
  @IsNotEmpty()
  password: string;
}
