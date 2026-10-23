import { IsIn, IsString, MaxLength, MinLength } from 'class-validator';
import {
  DIMENSIONS_IMAGE_TYPES,
  DimensionsImageType,
} from 'src/domains/catalog/services/product-specs.service';

/**
 * A just-uploaded dimensions diagram: the storage key the presign step
 * returned, not a URL, so the backend only ever attaches a file it can
 * check is the company's own.
 */
export class SetDimensionsImageDto {
  @IsString()
  @MinLength(1)
  @MaxLength(1024)
  key: string;

  @IsIn(Object.keys(DIMENSIONS_IMAGE_TYPES))
  mimeType: DimensionsImageType;
}
