import { IsUUID } from 'class-validator';

export class HistoryQueryDto {
  @IsUUID()
  storeId: string;
}
