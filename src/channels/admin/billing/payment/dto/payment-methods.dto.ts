import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  Min,
} from 'class-validator';

export enum PaymentMethodType {
  gateway = 'gateway',
  bank_transfer = 'bank_transfer',
  cash = 'cash',
  other = 'other',
  pos = 'pos',
  whatsapp = 'whatsapp',
}

export enum PaymentProvider {
  paystack = 'paystack',
  stripe = 'stripe',
  fincra = 'fincra',
}

export class BankDetailsDto {
  @IsString()
  @IsNotEmpty()
  accountName: string;

  @IsString()
  @IsNotEmpty()
  accountNumber: string;

  @IsString()
  @IsNotEmpty()
  bankName: string;

  @IsOptional()
  @IsString()
  sortCode?: string;

  @IsOptional()
  @IsString()
  instructions?: string; // e.g. "Use your Order Number as narration"
}

/**
 * Enable/disable a method (e.g. bank_transfer / paystack gateway)
 */
export class ToggleStorePaymentMethodDto {
  @IsUUID()
  storeId: string;

  @IsEnum(PaymentMethodType)
  method: PaymentMethodType;

  @IsOptional()
  @IsEnum(PaymentProvider)
  provider?: PaymentProvider; // required when method=gateway

  @IsBoolean()
  enabled: boolean;
}

/**
 * Upsert gateway config (Paystack/Stripe).
 * You can store OAuth tokens or API keys in config.
 * (Encrypt at rest if you store secrets)
 */
export class UpsertGatewayConfigDto {
  @IsUUID()
  storeId: string;

  @IsEnum(PaymentProvider)
  provider: PaymentProvider;

  @IsBoolean()
  enabled: boolean;

  @IsOptional()
  @IsObject()
  config?: Record<string, any>; // e.g. { publicKey, secretKey } or { connectedAccountId }
}

/**
 * Upsert bank transfer config (manual payments)
 */
export class UpsertBankTransferConfigDto {
  @IsUUID()
  storeId: string;

  @IsBoolean()
  enabled: boolean;

  @IsOptional()
  @IsObject()
  config?: Record<string, any>;

  /** Hours an unpaid bank-transfer order holds its stock before it's
   *  released and the order cancelled. 0 turns it off; omitted keeps the
   *  current setting (default 48). */
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(168)
  holdHours?: number;
}

export class WhatsAppConfigDto {
  @IsString()
  @IsNotEmpty()
  phoneNumber: string;
}

/**
 * Upsert WhatsApp checkout config (merchant's WhatsApp number for
 * "Checkout via WhatsApp" deep links)
 */
export class UpsertWhatsAppConfigDto {
  @IsUUID()
  storeId: string;

  @IsBoolean()
  enabled: boolean;

  @IsObject()
  config: WhatsAppConfigDto;
}
