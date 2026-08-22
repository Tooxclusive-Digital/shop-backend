import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Min,
} from 'class-validator';

export class UpdateServiceAddonDto {
  @IsOptional()
  @IsString()
  name?: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  priceMinor?: number;

  @IsOptional()
  @IsInt()
  sortOrder?: number;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsBoolean()
  requiresText?: boolean;

  @IsOptional()
  @IsIn(['text', 'address', 'notes'])
  responseType?: 'text' | 'address' | 'notes';

  @IsOptional()
  @IsString()
  textLabel?: string;

  @IsOptional()
  @IsUUID('7')
  requiresAddonId?: string;
}
