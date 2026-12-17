import {
  Controller,
  Get,
  Param,
  Post,
  SetMetadata,
  UseGuards,
} from '@nestjs/common';
import { CurrentUser } from 'src/channels/admin/common/decorator/current-user.decorator';
import { JwtAuthGuard } from 'src/channels/admin/common/guards/jwt-auth.guard';
import { User } from 'src/domains/iam/types/user.type';
import { PaymentReceiptService } from 'src/domains/finance/payment/services/payment-receipt.service';
import { PaymentService } from 'src/domains/finance/payment/services/payment.service';

@Controller('payments')
@UseGuards(JwtAuthGuard)
export class PaymentReceiptController {
  constructor(
    private readonly receipts: PaymentReceiptService,
    private readonly payments: PaymentService,
  ) {}

  // -----------------------------
  // Admin (JWT)
  // -----------------------------

  @Get('admin/:paymentId/receipt')
  @SetMetadata('permissions', ['payments.read'])
  async getReceiptAdmin(
    @CurrentUser() user: User,
    @Param('paymentId') paymentId: string,
  ) {
    const data = await this.receipts.getReceiptViewModel(
      user.companyId,
      paymentId,
    );
    return { data };
  }

  @Post('admin/:paymentId/receipt/pdf')
  @SetMetadata('permissions', ['payments.read'])
  async generateReceiptPdfAdmin(
    @CurrentUser() user: User,
    @Param('paymentId') paymentId: string,
  ) {
    // 1) generate pdf (slow path)
    const generated = await this.receipts.generateReceiptPdfUrl(
      user.companyId,
      paymentId,
    );

    // 2) persist url + storageKey on payment_receipts
    // (idempotent update, safe to call many times)
    await this.receipts.attachPdfToReceiptByPaymentId(
      user.companyId,
      paymentId,
      generated.pdfUrl,
      generated.storageKey,
    );

    return { data: generated };
  }

  /** The receipt without prices, to go in with a present. */
  @Post('admin/:paymentId/receipt/gift/pdf')
  @SetMetadata('permissions', ['payments.read'])
  async generateGiftReceiptPdfAdmin(
    @CurrentUser() user: User,
    @Param('paymentId') paymentId: string,
  ) {
    const data = await this.receipts.generateGiftReceiptPdfUrl(
      user.companyId,
      paymentId,
    );
    return { data };
  }

  @Post('admin/:paymentId/receipt/email')
  @SetMetadata('permissions', ['payments.read'])
  async emailReceiptAdmin(
    @CurrentUser() user: User,
    @Param('paymentId') paymentId: string,
  ) {
    const data = await this.payments.sendReceiptEmail(
      user.companyId,
      paymentId,
    );
    return { data };
  }

  /** POS re-print: resolve the order's latest payment, then generate. */
  @Post('admin/order/:orderId/receipt/pdf')
  @SetMetadata('permissions', ['payments.read'])
  async generateReceiptPdfForOrder(
    @CurrentUser() user: User,
    @Param('orderId') orderId: string,
  ) {
    const paymentId = await this.receipts.findLatestPaymentIdForOrder(
      user.companyId,
      orderId,
    );

    const generated = await this.receipts.generateReceiptPdfUrl(
      user.companyId,
      paymentId,
    );
    await this.receipts.attachPdfToReceiptByPaymentId(
      user.companyId,
      paymentId,
      generated.pdfUrl,
      generated.storageKey,
    );

    return { data: generated };
  }

  /** A gift receipt for the order's latest payment (POS and order pages). */
  @Post('admin/order/:orderId/receipt/gift/pdf')
  @SetMetadata('permissions', ['payments.read'])
  async generateGiftReceiptPdfForOrder(
    @CurrentUser() user: User,
    @Param('orderId') orderId: string,
  ) {
    const paymentId = await this.receipts.findLatestPaymentIdForOrder(
      user.companyId,
      orderId,
    );
    const data = await this.receipts.generateGiftReceiptPdfUrl(
      user.companyId,
      paymentId,
    );
    return { data };
  }
}
