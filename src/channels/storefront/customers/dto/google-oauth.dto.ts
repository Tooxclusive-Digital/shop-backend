import { IsString, IsUrl, MinLength } from 'class-validator';

export class GoogleOAuthExchangeDto {
  @IsString()
  @MinLength(10)
  code: string;

  @IsUrl({ require_tld: false })
  redirectUri: string;
}

export class GoogleOAuthRedeemDto {
  @IsString()
  @MinLength(10)
  code: string;
}
