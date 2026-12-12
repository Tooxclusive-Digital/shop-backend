import { IsBoolean, IsOptional, IsUUID } from 'class-validator';

export class UpdateReviewSettingsDto {
  /** Email customers a review link after an order or appointment. */
  @IsBoolean()
  requestEmails!: boolean;
}

/** One of the two: the review link for an order or an appointment. */
export class CreateReviewLinkDto {
  @IsOptional()
  @IsUUID()
  orderId?: string;

  @IsOptional()
  @IsUUID()
  appointmentId?: string;
}
