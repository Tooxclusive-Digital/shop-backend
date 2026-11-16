import {
  Controller,
  Get,
  Param,
  Patch,
  Query,
  Body,
  UseGuards,
  SetMetadata,
  Post,
  UseInterceptors,
  Ip,
} from '@nestjs/common';
import { User } from 'src/domains/iam/types/user.type';
import {
  CreateCustomerAddressAdminDto,
  ListCustomersDto,
  UpdateCustomerAddressAdminDto,
  UpdateCustomerAdminDto,
} from './dto';
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import { CreateCustomerDto } from './dto/register-customer.dto';
import { CreateWalkInCustomerDto } from './dto/create-walkin-customer.dto';
import { FileParseInterceptor } from 'src/infrastructure/interceptor/file-parse.interceptor';
import { AdminCustomersService } from 'src/domains/customers/admin-customers.service';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { CurrentUser } from '../common/decorator/current-user.decorator';
import { Audit } from '../audit/audit.decorator';
import { StoreCreditService } from 'src/domains/customers/store-credit/store-credit.service';
import { AdjustStoreCreditDto } from './dto/adjust-store-credit.dto';
import { CustomerSummaryService } from 'src/domains/customers/summary/customer-summary.service';

@Controller('admin/customers')
@UseGuards(JwtAuthGuard)
export class AdminCustomersController extends BaseController {
  constructor(
    private readonly adminCustomers: AdminCustomersService,
    private readonly storeCredit: StoreCreditService,
    private readonly summaries: CustomerSummaryService,
  ) {
    super();
  }

  @Post('walk-in')
  async createWalkIn(
    @CurrentUser() user: User,
    @Body() dto: CreateWalkInCustomerDto,
  ) {
    return this.adminCustomers.createWalkInCustomer(user.companyId, dto);
  }

  @Post('register')
  async adminRegister(
    @CurrentUser() user: User,
    @Body() dto: CreateCustomerDto,
  ) {
    return this.adminCustomers.adminCreateCustomer(
      user.companyId,
      dto,
      user.id,
    );
  }

  @Post('bulk/:storeId')
  @UseGuards(JwtAuthGuard)
  @SetMetadata('permissions', ['customers.update'])
  @Audit({ action: 'Customer Bulk Up', entity: 'Customers' })
  @UseInterceptors(FileParseInterceptor({ field: 'file', maxRows: 500 }))
  async bulkCreateCustomers(
    @Body() rows: any[],
    @CurrentUser() user: User,
    @Param('storeId') storeId: string | null,
  ) {
    return this.adminCustomers.bulkCreateCustomers(
      user.companyId,
      storeId,
      rows,
      user.id,
    );
  }

  @Post(':customerId/addresses')
  @SetMetadata('permissions', ['customers.update'])
  createAddress(
    @CurrentUser() user: User,
    @Param('customerId') customerId: string,
    @Body() dto: CreateCustomerAddressAdminDto,
  ) {
    return this.adminCustomers.createCustomerAddress(
      user.companyId,
      customerId,
      dto,
      user.id,
    );
  }

  @Patch(':customerId/addresses/:addressId')
  updateCustomerAddress(
    @Param('customerId') customerId: string,
    @Param('addressId') addressId: string,
    @Body() dto: UpdateCustomerAddressAdminDto,
    @CurrentUser() user: User,
  ) {
    return this.adminCustomers.updateCustomerAddress(
      user.companyId,
      customerId,
      addressId,
      dto,
      user.id,
    );
  }

  @Get()
  @SetMetadata('permissions', ['customers.read'])
  list(@CurrentUser() user: User, @Query() dto: ListCustomersDto) {
    return this.adminCustomers.listPeople(user.companyId, dto);
  }

  @Get('status-counts')
  @SetMetadata('permissions', ['customers.read'])
  statusCounts(@CurrentUser() user: User, @Query() dto: ListCustomersDto) {
    return this.adminCustomers.peopleCounts(user.companyId, dto);
  }

  @Get('only')
  @SetMetadata('permissions', ['customers.read'])
  listCustomersOnly(@CurrentUser() user: User, @Query() dto: ListCustomersDto) {
    return this.adminCustomers.listCustomers(user.companyId, dto);
  }

  @Get(':customerId')
  @SetMetadata('permissions', ['customers.read'])
  get(@CurrentUser() user: User, @Param('customerId') customerId: string) {
    return this.adminCustomers.getCustomer(user.companyId, customerId);
  }

  /**
   * The customer page's orders, channels, top products, open invoices,
   * latest payments and next deal, each part only for a role that may read
   * it (CustomerSummaryService).
   */
  @Get(':customerId/summary')
  @SetMetadata('permissions', ['customers.read'])
  summary(@CurrentUser() user: User, @Param('customerId') customerId: string) {
    return this.summaries.summary(user, customerId);
  }

  /** The customer's store credit balance and every change behind it. */
  @Get(':customerId/store-credit')
  @SetMetadata('permissions', ['customers.read'])
  storeCreditHistory(
    @CurrentUser() user: User,
    @Param('customerId') customerId: string,
  ) {
    return this.storeCredit.history(user.companyId, customerId);
  }

  /** Adds or takes away store credit by hand (owners and managers). */
  @Post(':customerId/store-credit/adjust')
  @SetMetadata('permissions', ['customers.credit.adjust'])
  adjustStoreCredit(
    @CurrentUser() user: User,
    @Param('customerId') customerId: string,
    @Body() dto: AdjustStoreCreditDto,
    @Ip() ip: string,
  ) {
    return this.storeCredit.adjust(user.companyId, customerId, dto, user, ip);
  }

  @Patch(':customerId')
  @SetMetadata('permissions', ['customers.update'])
  update(
    @CurrentUser() user: User,
    @Param('customerId') customerId: string,
    @Body() dto: UpdateCustomerAdminDto,
  ) {
    return this.adminCustomers.updateCustomer(
      user.companyId,
      customerId,
      dto,
      user.id,
    );
  }
}
