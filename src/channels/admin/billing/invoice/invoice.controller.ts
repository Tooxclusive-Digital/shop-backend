// src/modules/billing/invoice/controllers/invoices.controller.ts
import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Ip,
  Param,
  Patch,
  Post,
  Query,
  SetMetadata,
  UseGuards,
} from '@nestjs/common';
import { User } from 'src/domains/iam/types/user.type';
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import { CreateInvoiceFromOrderDto } from './dto/create-invoice-from-order.dto';
import { InvoiceIdParamDto } from './dto/invoice-id.param.dto';
import { IssueInvoiceDto } from './dto/issue-invoice.dto';
import { InvoiceLineIdParamDto } from './dto/invoice-line-id.param.dto';
import { UpdateInvoiceLineDto } from './dto/update-invoice-line.dto';
import { ListInvoicesQueryDto } from './dto/list-invoices.query.dto';
import { UpdateInvoiceDraftDto } from './dto/update-invoice-draft.dto';
import { UpdateInvoiceNotesDto } from './dto/update-invoice-notes.dto';
import { RecordInvoicePaymentDto } from '../payment/dto/record-invoice-payment.dto';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { PlanGuard } from '../../common/guards/plan.guard';
import { RequirePlanFeature } from '../../common/decorator/require-plan-feature.decorator';
import { InvoiceService } from 'src/domains/billing/invoice/invoice.service';
import { InvoiceReportService } from 'src/domains/reports/services/invoice-report.service';
import { PaymentService } from 'src/domains/billing/payment/services/payment.service';
import { CurrentUser } from '../../common/decorator/current-user.decorator';
import { CompanySettingsService } from 'src/domains/company-settings/company-settings.service';

@Controller('invoices')
@UseGuards(JwtAuthGuard, PlanGuard)
@RequirePlanFeature('invoicing')
export class AdminInvoiceController extends BaseController {
  constructor(
    private readonly invoiceService: InvoiceService,
    private readonly invoiceReportService: InvoiceReportService,
    private readonly paymentService: PaymentService,
    private readonly companySettings: CompanySettingsService,
  ) {
    super();
  }

  // Only creating a new invoice is blocked when the plugin is off —
  // existing invoices stay viewable, issuable and payable.
  @Post('from-order')
  @SetMetadata('permissions', ['billing.invoices.createFromOrder'])
  async createDraftFromOrder(
    @CurrentUser() user: User,
    @Body() dto: CreateInvoiceFromOrderDto,
  ) {
    if (
      !(await this.companySettings.isPluginEnabled(user.companyId, 'invoicing'))
    ) {
      throw new ForbiddenException(
        'Invoicing is turned off. Turn on the Invoices feature to create invoices.',
      );
    }
    return this.invoiceService.createDraftFromOrder(dto, user.companyId);
  }

  @Post(':invoiceId/recalculate')
  @SetMetadata('permissions', ['billing.invoices.recalculate'])
  async recalculateDraftTotals(
    @CurrentUser() user: User,
    @Param() params: InvoiceIdParamDto,
  ) {
    return this.invoiceService.recalculateDraftTotals(
      user.companyId,
      params.invoiceId,
    );
  }

  @Post(':invoiceId/issue')
  @SetMetadata('permissions', ['billing.invoices.issue'])
  async issueInvoice(
    @CurrentUser() user: User,
    @Param() params: InvoiceIdParamDto,
    @Body() dto: IssueInvoiceDto,
  ) {
    return this.invoiceService.issueInvoice(
      params.invoiceId,
      dto,
      user.companyId,
    );
  }

  // NOTE: must be declared before the ':invoiceId' route below, otherwise
  // Nest will try to match "reports/statement" as an invoiceId.
  @Get('reports/statement')
  @SetMetadata('permissions', ['billing.invoices.read'])
  async exportMonthlyStatement(
    @CurrentUser() user: User,
    @Query('from') from: string,
    @Query('to') to: string,
    @Query('format') format?: 'csv' | 'excel' | 'pdf',
    @Query('storeId') storeId?: string,
  ) {
    return this.invoiceReportService.exportMonthlyStatement(user.companyId, {
      from: new Date(from),
      to: new Date(to),
      storeId,
      format,
    });
  }

  @Get(':invoiceId')
  @SetMetadata('permissions', ['billing.invoices.read'])
  async getInvoice(
    @CurrentUser() user: User,
    @Param() params: InvoiceIdParamDto,
  ) {
    return this.invoiceService.getInvoiceWithLines(
      user.companyId,
      params.invoiceId,
    );
  }

  @Get()
  @SetMetadata('permissions', ['billing.invoices.read'])
  async listInvoices(
    @CurrentUser() user: User,
    @Query() query: ListInvoicesQueryDto,
  ) {
    return this.invoiceService.listInvoices(user.companyId, query);
  }

  @Patch(':invoiceId')
  async updateDraftInvoice(
    @Param('invoiceId') invoiceId: string,
    @Body() dto: UpdateInvoiceDraftDto,
    @CurrentUser() user: User,
    @Ip() ip: string,
  ) {
    const data = await this.invoiceService.updateDraftInvoice(
      user.companyId,
      invoiceId,
      dto,
      { userId: user.id, ip },
    );

    return { data };
  }

  @Patch(':invoiceId/notes')
  @SetMetadata('permissions', ['billing.invoices.updateDraft'])
  async updateInvoiceNotes(
    @Param() params: InvoiceIdParamDto,
    @Body() dto: UpdateInvoiceNotesDto,
    @CurrentUser() user: User,
    @Ip() ip: string,
  ) {
    const data = await this.invoiceService.updateInvoiceNotes(
      user.companyId,
      params.invoiceId,
      dto.notes ?? null,
      { userId: user.id, ip },
    );
    return { data };
  }

  @Patch(':invoiceId/lines/:lineId')
  @SetMetadata('permissions', ['billing.invoices.updateDraft'])
  async updateDraftLine(
    @CurrentUser() user: User,
    @Param() params: InvoiceLineIdParamDto,
    @Body() dto: UpdateInvoiceLineDto,
    @Ip() ip: string,
  ) {
    return this.invoiceService.updateDraftLineAndRecalculate(
      user.companyId,
      params.invoiceId,
      params.lineId,
      dto,
      { userId: user.id, ip },
    );
  }

  // Sync Invoice Series

  @Post('sync-invoice-series')
  async syncInvoiceSeries(@CurrentUser() user: User) {
    await this.invoiceService.seedDefaultInvoiceSeriesForCompany(
      user.companyId,
    );
    return { message: 'Invoice series synchronized successfully.' };
  }

  @Post(':invoiceId/payments')
  async recordInvoicePayment(
    @CurrentUser() user: User,
    @Param() params: InvoiceIdParamDto,
    @Body() dto: RecordInvoicePaymentDto,
  ) {
    return this.paymentService.recordInvoicePayment(
      {
        invoiceId: params.invoiceId,
        amount: dto.amount,
        currency: dto.currency,
        method: dto.method,
        reference: dto.reference ?? null,
        bankAccountId: dto.bankAccountId ?? null,
        meta: dto.meta ?? null,
        creditExtra: dto.creditExtra,
        evidenceDataUrl: dto.evidenceDataUrl,
        evidenceFileName: dto.evidenceFileName,
        evidenceNote: dto.evidenceNote,
      },
      user.companyId,
      user.id,
    );
  }
}
