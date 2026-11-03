import { ArrayMaxSize, IsArray, IsUUID } from 'class-validator';
import { MAX_VARIABLE_PRODUCT_PHOTOS } from 'src/domains/catalog/utils/product-media';

export class ReplaceOptionValueImagesDto {
  /**
   * The product's images to show when this value is selected, in
   * gallery order. Order is the array order — the admin reorders by
   * drag and sends the whole list, so a separate position field would
   * be a second way to say the same thing.
   *
   * An empty array is valid and means "untag everything for this
   * value", which falls the gallery back to the product's own images.
   */
  @IsArray()
  @ArrayMaxSize(MAX_VARIABLE_PRODUCT_PHOTOS)
  // v7, not v4: ids come from uuidv7() (see infrastructure/drizzle/id).
  @IsUUID('7', { each: true })
  imageIds: string[];
}
