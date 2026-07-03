import { IsInt, IsOptional, IsString, Min } from 'class-validator';
import { Type } from 'class-transformer';

export class ListAbandonedCartsDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  limit: number = 50;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  offset: number = 0;

  @IsOptional()
  @IsString()
  storeId?: string;
}
