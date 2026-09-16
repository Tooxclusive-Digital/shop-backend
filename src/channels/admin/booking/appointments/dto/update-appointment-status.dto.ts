import { IsBoolean, IsIn, IsOptional, IsString } from 'class-validator';

const STATUSES = ['confirmed', 'cancelled', 'completed', 'no_show'] as const;

export class UpdateAppointmentStatusDto {
  @IsIn(STATUSES)
  status: (typeof STATUSES)[number];

  @IsOptional()
  @IsString()
  cancellationReason?: string;

  @IsOptional()
  @IsString()
  internalNote?: string;

  /**
   * Only read when status = 'no_show' on an appointment that took a
   * deposit. Optional here rather than conditionally required, because
   * the service raises a specific error naming the amount at stake —
   * a class-validator message could not.
   */
  @IsOptional()
  @IsBoolean()
  depositRefunded?: boolean;
}
