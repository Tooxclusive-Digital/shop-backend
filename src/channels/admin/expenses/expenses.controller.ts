import {
  Body,
  Controller,
  Delete,
  Get,
  Ip,
  Param,
  Patch,
  Post,
  Query,
  SetMetadata,
  UseGuards,
} from '@nestjs/common';

import { User } from 'src/channels/admin/common/types/user.type';
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { CurrentUser } from '../common/decorator/current-user.decorator';
import { ExpensesService } from 'src/domains/expenses/expenses.service';
import { ExpenseLookupsService } from 'src/domains/expenses/expense-lookups.service';
import { AwsService } from 'src/infrastructure/aws/aws.service';
import {
  CreateExpenseCategoryDto,
  CreateExpenseDto,
  CreateSupplierDto,
  ListExpensesQueryDto,
  UpdateExpenseCategoryDto,
  UpdateExpenseDto,
  UpdateSupplierDto,
} from './dto/expense.dto';

@Controller('expenses')
@UseGuards(JwtAuthGuard)
export class ExpensesController extends BaseController {
  constructor(
    private readonly expenses: ExpensesService,
    private readonly lookups: ExpenseLookupsService,
    private readonly aws: AwsService,
  ) {
    super();
  }

  // ---------------- Expenses ----------------

  @Get()
  @SetMetadata('permissions', ['expenses.read'])
  list(@CurrentUser() user: User, @Query() query: ListExpensesQueryDto) {
    return this.expenses.list(user.companyId, query);
  }

  @Post()
  @SetMetadata('permissions', ['expenses.create'])
  create(
    @CurrentUser() user: User,
    @Ip() ip: string,
    @Body() dto: CreateExpenseDto,
  ) {
    return this.expenses.create(user.companyId, dto, user, ip);
  }

  @Patch(':expenseId')
  @SetMetadata('permissions', ['expenses.update'])
  update(
    @CurrentUser() user: User,
    @Ip() ip: string,
    @Param('expenseId') expenseId: string,
    @Body() dto: UpdateExpenseDto,
  ) {
    return this.expenses.update(user.companyId, expenseId, dto, user, ip);
  }

  @Delete(':expenseId')
  @SetMetadata('permissions', ['expenses.delete'])
  remove(
    @CurrentUser() user: User,
    @Ip() ip: string,
    @Param('expenseId') expenseId: string,
  ) {
    return this.expenses.remove(user.companyId, expenseId, user, ip);
  }

  /**
   * A presigned PUT so the browser uploads the receipt straight to S3.
   *
   * publicRead is false: a receipt is a merchant's private record, and
   * the list route signs a short-lived GET for it on read. Product
   * images go the other way because customers have to load them.
   */
  @Post('receipt-upload-url')
  @SetMetadata('permissions', ['expenses.create'])
  async receiptUploadUrl(
    @CurrentUser() user: User,
    @Body() body: { fileName: string; contentType: string },
  ) {
    const safeName = (body.fileName ?? 'receipt')
      .replace(/[^a-zA-Z0-9._-]/g, '-')
      .slice(-80);

    return this.aws.createPresignedPutUrl({
      key: `companies/${user.companyId}/expenses/${Date.now()}-${safeName}`,
      contentType: body.contentType,
      publicRead: false,
    });
  }

  // ---------------- Categories ----------------

  @Get('categories')
  @SetMetadata('permissions', ['expenses.read'])
  listCategories(
    @CurrentUser() user: User,
    @Query('includeInactive') includeInactive?: string,
  ) {
    return this.lookups.listCategories(
      user.companyId,
      includeInactive === 'true',
    );
  }

  @Post('categories')
  @SetMetadata('permissions', ['expenses.create'])
  createCategory(
    @CurrentUser() user: User,
    @Body() dto: CreateExpenseCategoryDto,
  ) {
    return this.lookups.createCategory(user.companyId, dto);
  }

  @Patch('categories/:categoryId')
  @SetMetadata('permissions', ['expenses.update'])
  updateCategory(
    @CurrentUser() user: User,
    @Param('categoryId') categoryId: string,
    @Body() dto: UpdateExpenseCategoryDto,
  ) {
    return this.lookups.updateCategory(user.companyId, categoryId, dto);
  }

  // ---------------- Suppliers ----------------

  @Get('suppliers')
  @SetMetadata('permissions', ['expenses.read'])
  listSuppliers(
    @CurrentUser() user: User,
    @Query('includeInactive') includeInactive?: string,
  ) {
    return this.lookups.listSuppliers(
      user.companyId,
      includeInactive === 'true',
    );
  }

  @Post('suppliers')
  @SetMetadata('permissions', ['expenses.create'])
  createSupplier(@CurrentUser() user: User, @Body() dto: CreateSupplierDto) {
    return this.lookups.createSupplier(user.companyId, dto);
  }

  @Patch('suppliers/:supplierId')
  @SetMetadata('permissions', ['expenses.update'])
  updateSupplier(
    @CurrentUser() user: User,
    @Param('supplierId') supplierId: string,
    @Body() dto: UpdateSupplierDto,
  ) {
    return this.lookups.updateSupplier(user.companyId, supplierId, dto);
  }
}
