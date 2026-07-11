import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Throttle, seconds } from '@nestjs/throttler';
import { ApiOperation, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import { AdminCustomersService } from 'src/domains/customers/admin-customers.service';
import { ListCustomersDto } from 'src/domains/customers/dto/list-customers.dto';
import { ExternalCreateCustomerDto } from './dto/external-create-customer.dto';
import { ApiKeyGuard } from 'src/domains/iam/api-keys/guard/api-key.guard';
import { ApiScopes } from 'src/domains/iam/api-keys/decorators/api-scopes.decorator';
import { ApiKeyThrottlerGuard } from '../common/guards/api-key-throttler.guard';
import { ApiConsumptionGuard } from '../common/guards/api-consumption.guard';
import {
  KeyCompanyId,
  KeyStoreId,
} from '../common/decorators/api-key-context.decorator';

@ApiTags('Customers')
@ApiSecurity('api-key')
@Controller('v1/customers')
@UseGuards(ApiKeyGuard, ApiKeyThrottlerGuard, ApiConsumptionGuard)
export class ExternalCustomersController extends BaseController {
  constructor(private readonly customers: AdminCustomersService) {
    super();
  }

  @Get()
  @ApiOperation({
    summary: 'List/search customers',
    description:
      'Requires scope customers:read. Search by name, email, or phone.',
  })
  @ApiScopes('customers:read')
  @Throttle({ default: { ttl: seconds(60), limit: 60 } })
  async list(
    @KeyCompanyId() companyId: string,
    @Query() query: ListCustomersDto,
  ) {
    return this.customers.listCustomers(companyId, query);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Customer detail (includes addresses)' })
  @ApiScopes('customers:read')
  @Throttle({ default: { ttl: seconds(60), limit: 60 } })
  async detail(@KeyCompanyId() companyId: string, @Param('id') id: string) {
    return this.customers.getCustomer(companyId, id);
  }

  @Post()
  @ApiOperation({
    summary: 'Create a customer',
    description: 'Requires scope customers:write. Limited to 10 requests/min.',
  })
  @ApiScopes('customers:write')
  @Throttle({ default: { ttl: seconds(60), limit: 10 } })
  async create(
    @KeyCompanyId() companyId: string,
    @KeyStoreId() storeId: string,
    @Body() dto: ExternalCreateCustomerDto,
  ) {
    // the key's store wins — external callers don't know internal store ids
    return this.customers.adminCreateCustomer(
      companyId,
      { ...dto, storeId },
      null,
    );
  }
}
