import {
  IsString,
  IsOptional,
  IsInt,
  Matches,
  MaxLength,
  MinLength,
  IsArray,
  ValidateNested,
  ArrayMaxSize,
} from 'class-validator';
import { Type } from 'class-transformer';

export class CreateProductColorDto {
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  name: string;

  // #RGB or #RRGGBB — the service normalises to the uppercase long form.
  @IsString()
  @Matches(/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/, {
    message: 'hex must be a colour like #5C011A or #FFF',
  })
  hex: string;

  @IsOptional()
  @IsInt()
  position?: number;
}

export class BulkCreateProductColorsDto {
  @IsArray()
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => CreateProductColorDto)
  colors: CreateProductColorDto[];
}
