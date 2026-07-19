import {
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
} from 'class-validator';

export class ChatMessageDto {
  @IsUUID()
  storeId: string;

  @IsString()
  @IsNotEmpty()
  message: string;

  /** Which client is asking — how-to guides differ between web and app. */
  @IsOptional()
  @IsIn(['web', 'mobile'])
  channel?: 'web' | 'mobile';
}
