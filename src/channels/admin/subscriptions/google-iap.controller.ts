// src/channels/admin/subscriptions/google-iap.controller.ts
import {
  Body,
  Controller,
  Headers,
  HttpCode,
  HttpStatus,
  Post,
  SetMetadata,
  UseGuards,
} from '@nestjs/common';
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { CurrentUser } from '../common/decorator/current-user.decorator';
import { User } from 'src/domains/iam/types/user.type';
import { GoogleSubscriptionPaymentService } from 'src/domains/subscriptions/services/google-subscription-payment.service';
import { GoogleWebhookService } from 'src/domains/subscriptions/services/google-webhook.service';
import {
  ConfirmGooglePurchaseDto,
  GooglePubSubPushDto,
} from './dto/google-iap.dto';

// Mirrors AppleIapController — separate controller, no shared DTOs with
// the Paystack routes, single collapsed confirm step since Play Billing
// already charged the user client-side before the server hears anything.
@Controller('subscriptions/google')
@UseGuards(JwtAuthGuard)
export class GoogleIapController extends BaseController {
  constructor(
    private readonly googleSubscriptionPayment: GoogleSubscriptionPaymentService,
  ) {
    super();
  }

  @Post('confirm')
  @SetMetadata('permissions', ['subscription.manage'])
  confirmPurchase(
    @CurrentUser() user: User,
    @Body() body: ConfirmGooglePurchaseDto,
  ) {
    return this.googleSubscriptionPayment.confirmPurchase(
      user.companyId,
      body.purchaseToken,
    );
  }
}

// ── Real-time Developer Notifications — no JWT guard ──────────
// Google can't attach your app's JWT either, same as Apple. Unlike
// Apple's self-signed JWS payload, RTDN's body carries no verifiable
// signature at all -- authenticity instead depends on the Pub/Sub push
// request itself carrying a Google-signed bearer token, checked by
// GoogleWebhookService.verifyPushRequest() before anything in the body
// is decoded or trusted. This is the one place this domain's Google
// implementation is NOT a straight mirror of Apple's: Apple's security
// model needed nothing at this layer, Google's needs this check or the
// endpoint would accept a forged "subscription renewed" POST from
// anyone who found the URL.
@Controller('webhooks/google/subscriptions')
export class GoogleWebhookController extends BaseController {
  constructor(private readonly googleWebhook: GoogleWebhookService) {
    super();
  }

  @Post()
  @HttpCode(HttpStatus.OK)
  async handleWebhook(
    @Headers('authorization') authorization: string | undefined,
    @Body() body: GooglePubSubPushDto,
  ) {
    await this.googleWebhook.verifyPushRequest(authorization);
    const notification = this.googleWebhook.decodeEnvelope(body.message.data);
    await this.googleWebhook.handleNotification(notification);
    // Pub/Sub retries push delivery on anything other than a 2xx, so a
    // 200 here (via HttpCode above) is what stops it re-sending an event
    // already handled -- same as Apple's `{ received: true }` ack.
    return { received: true };
  }
}
