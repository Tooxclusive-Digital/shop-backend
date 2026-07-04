import { ArrayMinSize, IsArray, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';
import { BundleItemDto } from './create-product.dto';

export class UpdateBundleItemsDto {
  @IsArray()
  @ArrayMinSize(2, { message: 'A bundle needs at least 2 components' })
  @ValidateNested({ each: true })
  @Type(() => BundleItemDto)
  items!: BundleItemDto[];
}
