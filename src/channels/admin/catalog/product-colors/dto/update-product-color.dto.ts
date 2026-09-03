import {
  IsString,
  IsOptional,
  IsInt,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';

export class UpdateProductColorDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  name?: string;

  @IsOptional()
  @IsString()
  @Matches(/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/, {
    message: 'hex must be a colour like #5C011A or #FFF',
  })
  hex?: string;

  @IsOptional()
  @IsInt()
  position?: number;
}
