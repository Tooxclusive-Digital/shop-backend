import { IsIn, IsOptional, IsString } from 'class-validator';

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
}
