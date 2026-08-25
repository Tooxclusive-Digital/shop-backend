// src/channels/admin/subscriptions/apple-iap.controller.ts
import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  SetMetadata,
  UseGuards,
} from '@nestjs/common';
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { CurrentUser } from '../common/decorator/current-user.decorator';
import { User } from 'src/channels/admin/common/types/user.type';
import { AppleSubscriptionPaymentService } from 'src/domains/subscriptions/services/apple-subscription-payment.service';
import { AppleWebhookService } from 'src/domains/subscriptions/services/apple-webhook.service';
import { ConfirmApplePurchaseDto, AppleWebhookDto } from './dto/apple-iap.dto';

// Separate controller, not folded into SubscriptionsController — no
// shared DTOs with the Paystack routes, and a single collapsed step
// (no initiate/verify split) since the purchase already happened
// client-side in StoreKit before the server hears anything.
@Controller('subscriptions/apple')
@UseGuards(JwtAuthGuard)
export class AppleIapController extends BaseController {
  constructor(
    private readonly appleSubscriptionPayment: AppleSubscriptionPaymentService,
  ) {
    super();
  }

  @Post('confirm')
  @SetMetadata('permissions', ['subscription.manage'])
  confirmPurchase(
    @CurrentUser() user: User,
    @Body() body: ConfirmApplePurchaseDto,
  ) {
    return this.appleSubscriptionPayment.confirmPurchase(
      user.companyId,
      body.signedTransactionJWS,
    );
  }
}

// ── App Store Server Notifications V2 — no JWT guard ─────────
// Apple can't attach your app's JWT. Unlike Paystack's HMAC header, the
// payload's own JWS carries its signature — verified inside
// AppleWebhookService.processWebhook() before handleEvent() touches any
// field, so there's no separate raw-body/header check needed here.
@Controller('webhooks/apple/subscriptions')
export class AppleWebhookController extends BaseController {
  constructor(private readonly appleWebhook: AppleWebhookService) {
    super();
  }

  @Post()
  @HttpCode(HttpStatus.OK)
  async handleWebhook(@Body() body: AppleWebhookDto) {
    const notification = await this.appleWebhook.processWebhook(
      body.signedPayload,
    );
    await this.appleWebhook.handleEvent(notification);
    return { received: true };
  }
}
