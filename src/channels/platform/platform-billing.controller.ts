import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import { PlatformBillingService } from 'src/domains/platform/services/platform-billing.service';
import { PlatformAdminGuard } from './platform-admin.guard';
import {
  ChangeCreditsDto,
  CheckTopupDto,
  ExtendSubscriptionDto,
  RecordInvoicePaymentDto,
  RefundInvoiceDto,
} from './dto/billing.dto';

/**
 * A merchant's subscription and invoices, and the changes support makes by
 * hand. Platform-only, behind the shared internal key; the service also
 * refuses anyone who isn't an owner.
 */
@Controller('platform/merchants/:companyId/billing')
@UseGuards(PlatformAdminGuard)
export class PlatformBillingController extends BaseController {
  constructor(private readonly billing: PlatformBillingService) {
    super();
  }

  @Get()
  get(@Param('companyId', ParseUUIDPipe) companyId: string) {
    return this.billing.getBilling(companyId);
  }

  @Post('extend')
  extend(
    @Param('companyId', ParseUUIDPipe) companyId: string,
    @Body() dto: ExtendSubscriptionDto,
  ) {
    return this.billing.extend(companyId, dto);
  }

  @Post('invoices/:invoiceId/payment')
  recordPayment(
    @Param('companyId', ParseUUIDPipe) companyId: string,
    @Param('invoiceId', ParseUUIDPipe) invoiceId: string,
    @Body() dto: RecordInvoicePaymentDto,
  ) {
    return this.billing.recordPayment(companyId, invoiceId, dto);
  }

  @Post('invoices/:invoiceId/refund')
  refund(
    @Param('companyId', ParseUUIDPipe) companyId: string,
    @Param('invoiceId', ParseUUIDPipe) invoiceId: string,
    @Body() dto: RefundInvoiceDto,
  ) {
    return this.billing.refund(companyId, invoiceId, dto);
  }

  @Post('credits')
  changeCredits(
    @Param('companyId', ParseUUIDPipe) companyId: string,
    @Body() dto: ChangeCreditsDto,
  ) {
    return this.billing.changeCredits(companyId, dto);
  }

  /** Asks Paystack about a purchase that never completed. */
  @Post('topups/:topupId/check')
  checkTopup(
    @Param('companyId', ParseUUIDPipe) companyId: string,
    @Param('topupId', ParseUUIDPipe) topupId: string,
    @Body() dto: CheckTopupDto,
  ) {
    return this.billing.checkTopup(companyId, topupId, dto);
  }
}
