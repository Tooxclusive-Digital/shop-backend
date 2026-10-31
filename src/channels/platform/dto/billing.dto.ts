import {
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Every billing change names the support-app owner making it. */
class BillingActorDto {
  @IsUUID()
  actorId!: string;
}

export class ExtendSubscriptionDto extends BillingActorDto {
  /** YYYY-MM-DD the subscription (or trial) now runs to. */
  @Matches(DAY, { message: 'periodEnd must be YYYY-MM-DD' })
  periodEnd!: string;

  /** Why, for the history: "goodwill after the outage", "trial for onboarding". */
  @IsString()
  @MinLength(3)
  @MaxLength(500)
  reason!: string;
}

export class RecordInvoicePaymentDto extends BillingActorDto {
  /** YYYY-MM-DD the money arrived. */
  @Matches(DAY, { message: 'paidAt must be YYYY-MM-DD' })
  paidAt!: string;

  /** The bank transfer's reference, kept on the invoice. */
  @IsOptional()
  @IsString()
  @MaxLength(120)
  reference?: string | null;
}

export class RefundInvoiceDto extends BillingActorDto {
  @IsString()
  @IsNotEmpty()
  @MinLength(3)
  @MaxLength(500)
  reason!: string;
}
