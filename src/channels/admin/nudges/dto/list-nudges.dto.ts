import { IsOptional, IsUUID } from 'class-validator';

export class ListNudgesDto {
  @IsOptional()
  @IsUUID()
  storeId?: string;
}
