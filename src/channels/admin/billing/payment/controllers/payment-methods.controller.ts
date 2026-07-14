// src/modules/billing/payments/controllers/store-payment-methods.controller.ts
import {
  Body,
  Controller,
  Get,
  Post,
  Query,
  SetMetadata,
  UseGuards,
} from '@nestjs/common';

import { User } from 'src/channels/admin/common/types/user.type';
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import {
  ToggleStorePaymentMethodDto,
  UpsertBankTransferConfigDto,
  UpsertGatewayConfigDto,
  UpsertWhatsAppConfigDto,
} from '../dto/payment-methods.dto';
import { PaymentMethodsService } from 'src/domains/billing/payment/services/payment-methods.service';
import { JwtAuthGuard } from 'src/channels/admin/common/guards/jwt-auth.guard';
import { CurrentUser } from 'src/channels/admin/common/decorator/current-user.decorator';

@Controller('payments')
@UseGuards(JwtAuthGuard)
export class PaymentMethodsController extends BaseController {
  constructor(private readonly storeMethods: PaymentMethodsService) {
    super();
  }

  /**
   * List all configured payment methods for a store (admin)
   * GET /payments/admin/stores/payment-methods?storeId=...
   */

  @Get('admin/stores/payment-methods')
  @SetMetadata('permissions', ['payments.read'])
  async listStoreMethods(
    @CurrentUser() user: User,
    @Query('storeId') storeId: string,
  ) {
    return this.storeMethods.listStoreMethods(user.companyId, storeId);
  }

  /**
   * Toggle a method on/off (bank_transfer, gateway provider, etc.)
   * POST /payments/admin/stores/payment-methods/toggle
   */
  @Post('admin/stores/payment-methods/toggle')
  @SetMetadata('permissions', ['payments.write'])
  async toggleMethod(
    @CurrentUser() user: User,
    @Body() dto: ToggleStorePaymentMethodDto,
  ) {
    return this.storeMethods.toggle(user.companyId, dto);
  }

  /**
   * Upsert gateway config (Paystack/Stripe)
   * POST /payments/admin/stores/payment-methods/gateway
   */
  @Post('admin/stores/payment-methods/gateway')
  @SetMetadata('permissions', ['payments.write'])
  async upsertGateway(
    @CurrentUser() user: User,
    @Body() dto: UpsertGatewayConfigDto,
  ) {
    return this.storeMethods.upsertGateway(user.companyId, dto);
  }

  /**
   * Upsert bank transfer config (manual payment method)
   * POST /payments/admin/stores/payment-methods/bank-transfer
   */
  @Post('admin/stores/payment-methods/bank-transfer')
  @SetMetadata('permissions', ['payments.write'])
  async upsertBankTransfer(
    @CurrentUser() user: User,
    @Body() dto: UpsertBankTransferConfigDto,
  ) {
    return this.storeMethods.upsertBankTransfer(user.companyId, dto);
  }

  /**
   * Upsert WhatsApp checkout config (merchant's WhatsApp number)
   * POST /payments/admin/stores/payment-methods/whatsapp
   */
  @Post('admin/stores/payment-methods/whatsapp')
  @SetMetadata('permissions', ['payments.write'])
  async upsertWhatsApp(
    @CurrentUser() user: User,
    @Body() dto: UpsertWhatsAppConfigDto,
  ) {
    return this.storeMethods.upsertWhatsApp(user.companyId, dto);
  }
}
