import { IsBoolean } from 'class-validator';

export class SetStorefrontPausedDto {
  @IsBoolean()
  paused: boolean;
}
