// src/channels/admin/subscriptions/dto/subscriptions.dto.ts
import {
  IsBoolean,
  IsString,
  IsNotEmpty,
  IsOptional,
  IsIn,
  IsNumber,
  IsPositive,
  Matches,
} from 'class-validator';
import { Type } from 'class-transformer';
import {
  BillingCycle,
  billingCycleEnum,
} from 'src/infrastructure/drizzle/schema/enum.schema';

// callbackUrl is only ever passed by the mobile apps (app/, pos/) — they
// need Paystack to redirect back to an app-scheme deep link (e.g.
// salescenta://payment-callback) once expo-web-browser's in-app browser
// sheet completes checkout, instead of admin-web's own billing page.
// Optional so admin-web's existing requests are unaffected and keep
// resolving to the hardcoded default in the services below.
//
// IsUrl() rejects custom app schemes like salescenta:// even with
// protocols widened — validator.js's isURL special-cases http(s) parsing.
// A plain scheme+rest pattern is all that's needed here since this value
// is only ever handed straight to Paystack as callback_url, never parsed
// or navigated to server-side.
const CALLBACK_URL_PATTERN = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\/.+/;

export class InitiateSubscriptionDto {
  @IsString()
  @IsNotEmpty()
  planId!: string;

  @IsString()
  @IsIn(billingCycleEnum.enumValues)
  billingCycle!: BillingCycle;

  @IsOptional()
  @Matches(CALLBACK_URL_PATTERN, {
    message: 'callbackUrl must be a URL address',
  })
  callbackUrl?: string;

  // The auto-renew checkbox at checkout. Absent means off.
  @IsOptional()
  @IsBoolean()
  autoRenew?: boolean;
}

export class InitiateTopupDto {
  @IsNumber()
  @IsPositive()
  @Type(() => Number)
  credits!: number;

  @IsOptional()
  @Matches(CALLBACK_URL_PATTERN, {
    message: 'callbackUrl must be a URL address',
  })
  callbackUrl?: string;
}

export class RenewSubscriptionDto {
  @IsOptional()
  @Matches(CALLBACK_URL_PATTERN, {
    message: 'callbackUrl must be a URL address',
  })
  callbackUrl?: string;
}

export class VerifyTopupDto {
  @IsString()
  @IsNotEmpty()
  reference!: string;
}

export class CancelSubscriptionDto {
  @IsString()
  @IsOptional()
  reason?: string;
}
