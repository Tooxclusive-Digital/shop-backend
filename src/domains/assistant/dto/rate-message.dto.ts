import { IsIn, IsString } from 'class-validator';

export class RateMessageDto {
  @IsString()
  storeId!: string;

  @IsString()
  logId!: string;

  @IsIn(['good', 'bad'])
  rating!: 'good' | 'bad';
}
