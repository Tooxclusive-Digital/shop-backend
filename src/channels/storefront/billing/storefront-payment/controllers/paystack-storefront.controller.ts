// src/modules/billing/payments/controllers/paystack-storefront.controller.ts

import { Controller, Get, SetMetadata, UseGuards } from '@nestjs/common';

import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import { StorefrontGuard } from 'src/channels/storefront/common/guard/storefront.guard';
import { CurrentCompanyId } from 'src/channels/storefront/common/decorators/current-company-id.decorator';
import { CurrentStoreId } from 'src/channels/storefront/common/decorators/current-store.decorator';
import { PaystackService } from 'src/domains/billing/payment/services/paystack.service';

// Card payments start and confirm through the checkout (/storefront/checkouts/:id/paystack/*), which builds them server-side.
@Controller('payments/paystack')
@UseGuards(StorefrontGuard)
export class PaystackStorefrontController extends BaseController {
  constructor(private readonly paystackService: PaystackService) {
    super();
  }

  // --------------------------------------------------------
  // Get Paystack checkout config (public safe config)
  // --------------------------------------------------------

  @Get('/public/config')
  @SetMetadata('permissions', ['payments.read'])
  async getConfig(
    @CurrentCompanyId() companyId: string,
    @CurrentStoreId() storeId: string,
  ) {
    // ✅ Not wrapped in { data } — BaseController's ResponseInterceptor
    // already envelopes every return value as { status, data }; wrapping
    // again here double-nests it and breaks the frontend's unwrap.
    return this.paystackService.getPublicCheckoutConfig(companyId, storeId);
  }
}
