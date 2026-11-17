import {
  IsEmail,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';
import { MESSAGE_MAX_CHARS } from 'src/domains/inbox/conversations.service';

export class StartChatDto {
  /** The page the chat was opened on. */
  @IsOptional()
  @IsString()
  @MaxLength(500)
  pageUrl?: string;

  /** The product in view, for "Help me choose". */
  @IsOptional()
  @IsString()
  @MaxLength(200)
  productSlug?: string;
}

export class ChatMessageDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(MESSAGE_MAX_CHARS)
  text!: string;
}

export class ChatMessagesQueryDto {
  /** The last message the visitor has; only newer ones come back. */
  @IsOptional()
  @IsUUID()
  after?: string;
}

export class ChatContactDto {
  @IsOptional()
  @IsString()
  @MaxLength(80)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(30)
  phone?: string;

  @IsOptional()
  @IsEmail()
  @MaxLength(200)
  email?: string;
}
