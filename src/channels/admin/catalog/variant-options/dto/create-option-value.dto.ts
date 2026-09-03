import {
  IsString,
  IsOptional,
  IsInt,
  Min,
  IsUUID,
  ValidateIf,
} from 'class-validator';
import { Type } from 'class-transformer';

export class CreateOptionValueDto {
  @IsString()
  value: string; // e.g. "S", "M", "Red"

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  position?: number;

  // Palette colour backing this value. Explicit null clears it, which is
  // how a merchant unmaps a value without deleting it — hence ValidateIf
  // rather than a plain @IsUUID that would reject null.
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsUUID()
  productColorId?: string | null;
}
