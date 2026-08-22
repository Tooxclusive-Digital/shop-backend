import { IsBoolean, IsDateString, IsOptional, IsUUID } from 'class-validator';

export class RescheduleAppointmentDto {
  @IsDateString()
  startAt!: string;

  @IsOptional()
  @IsUUID()
  resourceId?: string;

  @IsOptional()
  @IsBoolean()
  force?: boolean;
}
