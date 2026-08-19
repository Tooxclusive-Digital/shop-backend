import { IsIn } from 'class-validator';

// Deliberately excludes 'pending' — a merchant marks a deposit received
// or reverses that, never resets it back to pending manually.
const PAYMENT_STATUSES = ['succeeded', 'reversed'] as const;

export class UpdateAppointmentPaymentStatusDto {
  @IsIn(PAYMENT_STATUSES)
  paymentStatus: (typeof PAYMENT_STATUSES)[number];
}
