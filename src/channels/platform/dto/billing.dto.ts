import {
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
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

  /** Also add the credits their plan gives for one billing cycle. */
  @IsOptional()
  @IsBoolean()
  addPlanCredits?: boolean;
}

export class ChangeCreditsDto extends BillingActorDto {
  @IsIn(['add', 'remove'])
  direction!: 'add' | 'remove';

  /** Capped so a slipped zero can't hand out millions. */
  @IsInt()
  @Min(1)
  @Max(100_000)
  amount!: number;

  /** Kept in the history, and on the merchant's own credits page. */
  @IsString()
  @MinLength(3)
  @MaxLength(300)
  reason!: string;
}

export class CheckTopupDto extends BillingActorDto {}

export class RefundInvoiceDto extends BillingActorDto {
  @IsString()
  @IsNotEmpty()
  @MinLength(3)
  @MaxLength(500)
  reason!: string;
}
