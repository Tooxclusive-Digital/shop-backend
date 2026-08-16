// src/channels/admin/integration/google-calendar/dto/set-enabled.dto.ts
import { IsBoolean } from 'class-validator';

export class SetGoogleCalendarEnabledDto {
  @IsBoolean()
  enabled: boolean;
}
