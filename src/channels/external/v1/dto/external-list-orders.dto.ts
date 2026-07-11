import { OmitType } from '@nestjs/swagger';
import { IsOptional, IsString } from 'class-validator';
import { ListOrdersDto } from 'src/domains/commerce/orders/dto/list-orders.dto';

// External callers never supply storeId — it comes from the API key
export class ExternalListOrdersDto extends OmitType(ListOrdersDto, [
  'storeId',
] as const) {
  // opaque cursor from a previous response's nextCursor
  @IsOptional()
  @IsString()
  cursor?: string;
}
