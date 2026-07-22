import {
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';

class AltPaymentMethodDto {
  @IsOptional()
  @IsString()
  label?: string;

  @IsOptional()
  @IsString()
  value?: string;
}

export class UpdateQuoteBrandingDto {
  @IsOptional()
  @IsUUID()
  storeId?: string;

  @IsOptional()
  @IsString()
  bannerUrl?: string;

  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => AltPaymentMethodDto)
  altPaymentMethod?: AltPaymentMethodDto;

  @IsOptional()
  @IsString()
  footerNote?: string;
}
