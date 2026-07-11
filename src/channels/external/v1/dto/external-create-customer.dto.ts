import { OmitType } from '@nestjs/swagger';
import { CreateCustomerDto } from 'src/domains/customers/dto/register-customer.dto';

// External callers never supply storeId — it comes from the API key
export class ExternalCreateCustomerDto extends OmitType(CreateCustomerDto, [
  'storeId',
] as const) {}
