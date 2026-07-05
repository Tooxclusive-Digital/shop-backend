import { IsString, MinLength } from 'class-validator';

export class RefreshCustomerTokenDto {
  @IsString()
  @MinLength(1)
  refreshToken: string;
}
