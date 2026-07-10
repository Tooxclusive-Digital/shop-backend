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
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import { AdminCustomersService } from 'src/domains/customers/admin-customers.service';
import { ListCustomersDto } from 'src/domains/customers/dto/list-customers.dto';
import { CreateCustomerDto } from 'src/domains/customers/dto/register-customer.dto';
import { ApiKeyGuard } from 'src/domains/iam/api-keys/guard/api-key.guard';
import { ApiScopes } from 'src/domains/iam/api-keys/decorators/api-scopes.decorator';
import { ApiKeyThrottlerGuard } from '../common/guards/api-key-throttler.guard';
import { KeyCompanyId } from '../common/decorators/api-key-context.decorator';

@Controller('v1/customers')
@UseGuards(ApiKeyGuard, ApiKeyThrottlerGuard)
export class ExternalCustomersController extends BaseController {
  constructor(private readonly customers: AdminCustomersService) {
    super();
  }

  @Get()
  @ApiScopes('customers:read')
  @Throttle({ default: { ttl: seconds(60), limit: 60 } })
  async list(
    @KeyCompanyId() companyId: string,
    @Query() query: ListCustomersDto,
  ) {
    return this.customers.listCustomers(companyId, query);
  }

  @Get(':id')
  @ApiScopes('customers:read')
  @Throttle({ default: { ttl: seconds(60), limit: 60 } })
  async detail(@KeyCompanyId() companyId: string, @Param('id') id: string) {
    return this.customers.getCustomer(companyId, id);
  }

  @Post()
  @ApiScopes('customers:write')
  @Throttle({ default: { ttl: seconds(60), limit: 10 } })
  async create(
    @KeyCompanyId() companyId: string,
    @Body() dto: CreateCustomerDto,
  ) {
    return this.customers.adminCreateCustomer(companyId, dto, null);
  }
}
