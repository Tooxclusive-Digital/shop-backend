import { Type } from 'class-transformer';
import {
  IsDate,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';
import {
  INBOX_CHANNELS,
  INBOX_TABS,
  MESSAGE_MAX_CHARS,
  type InboxChannel,
  type InboxTab,
} from 'src/domains/inbox/conversations.service';

export class InboxStoreQueryDto {
  @IsUUID()
  storeId!: string;

  /** One channel's chats; all of them without it. */
  @IsOptional()
  @IsIn(INBOX_CHANNELS)
  channel?: InboxChannel;
}

export class InboxListQueryDto extends InboxStoreQueryDto {
  @IsOptional()
  @IsIn(INBOX_TABS)
  tab?: InboxTab;

  /** Older chats than this last-message time. */
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  before?: Date;
}

export class InboxReplyDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(MESSAGE_MAX_CHARS)
  body!: string;
}

export class InboxStatusDto {
  @IsIn(['open', 'closed'])
  status!: 'open' | 'closed';
}
