import { IsNotEmpty, IsString, IsUUID } from 'class-validator';

export class ChatMessageDto {
  @IsUUID()
  storeId: string;

  @IsString()
  @IsNotEmpty()
  message: string;
}
