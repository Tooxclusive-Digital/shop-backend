import { IsIn, IsOptional, IsString } from 'class-validator';

// Deliberately excludes 'pending' — a merchant marks a deposit received
// or reverses that, never resets it back to pending manually.
const PAYMENT_STATUSES = ['succeeded', 'reversed'] as const;
const PAYMENT_METHODS = [
  'bank_transfer',
  'cash',
  'card_manual',
  'other',
] as const;

export class UpdateAppointmentPaymentStatusDto {
  @IsIn(PAYMENT_STATUSES)
  paymentStatus: (typeof PAYMENT_STATUSES)[number];

  // Only meaningful on the transition into 'succeeded' — how the merchant
  // actually received the deposit, recorded on the order's payment row.
  @IsOptional()
  @IsIn(PAYMENT_METHODS)
  method?: (typeof PAYMENT_METHODS)[number];

  @IsOptional()
  @IsString()
  reference?: string;

  @IsOptional()
  @IsString()
  note?: string;
}
