// src/channels/admin/subscriptions/dto/apple-iap.dto.ts
import { IsString, IsNotEmpty } from 'class-validator';

export class ConfirmApplePurchaseDto {
  @IsString()
  @IsNotEmpty()
  signedTransactionJWS!: string;
}

export class AppleWebhookDto {
  @IsString()
  @IsNotEmpty()
  signedPayload!: string;
}
