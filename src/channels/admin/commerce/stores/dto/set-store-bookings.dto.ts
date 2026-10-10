import { IsBoolean } from 'class-validator';

export class SetStoreBookingsDto {
  @IsBoolean()
  enabled: boolean;
}
