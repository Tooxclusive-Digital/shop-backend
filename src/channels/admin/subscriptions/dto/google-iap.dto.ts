// src/channels/admin/subscriptions/dto/google-iap.dto.ts
import {
  IsString,
  IsNotEmpty,
  ValidateNested,
  IsOptional,
} from 'class-validator';
import { Type } from 'class-transformer';

export class ConfirmGooglePurchaseDto {
  @IsString()
  @IsNotEmpty()
  purchaseToken!: string;
}

// Mirrors the fixed Pub/Sub push envelope shape — see
// https://cloud.google.com/pubsub/docs/push#receive_push -- not
// something we control the shape of, so this is transcribed from
// Google's spec rather than reused from elsewhere.
class PubSubMessageDto {
  @IsString()
  @IsNotEmpty()
  data!: string;

  @IsString()
  @IsOptional()
  messageId?: string;

  @IsOptional()
  attributes?: Record<string, string>;
}

export class GooglePubSubPushDto {
  @ValidateNested()
  @Type(() => PubSubMessageDto)
  message!: PubSubMessageDto;

  @IsString()
  @IsOptional()
  subscription?: string;
}
