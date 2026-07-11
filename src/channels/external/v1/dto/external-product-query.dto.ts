import { OmitType } from '@nestjs/swagger';
import { ProductQueryDto } from 'src/domains/catalog/dtos/products/product-query.dto';

// External callers never supply storeId — it comes from the API key
export class ExternalProductQueryDto extends OmitType(ProductQueryDto, [
  'storeId',
] as const) {}
