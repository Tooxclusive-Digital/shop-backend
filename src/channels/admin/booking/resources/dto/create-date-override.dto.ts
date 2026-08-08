import { IsBoolean, IsDateString, IsOptional, IsString } from 'class-validator';

export class CreateDateOverrideDto {
  @IsDateString()
  date: string;

  @IsOptional()
  @IsBoolean()
  isClosed?: boolean;

  @IsOptional()
  @IsString()
  startTime?: string;

  @IsOptional()
  @IsString()
  endTime?: string;

  @IsOptional()
  @IsString()
  reason?: string;
}
