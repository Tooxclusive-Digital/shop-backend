import { IsBoolean } from 'class-validator';

export class SetBookingsDto {
  @IsBoolean()
  enabled: boolean;
}
