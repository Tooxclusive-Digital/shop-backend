import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  ValidateNested,
} from 'class-validator';

/** Emails go one after another, so a request is kept to a minute's worth. */
const MAX_ITEMS = 50;

export class StoreDto {
  @IsUUID()
  storeId: string;
}

export class BoardQueryDto extends StoreDto {
  /** Only this person's deals. */
  @IsOptional()
  @IsUUID()
  person?: string;
}

export class OpenQueryDto extends StoreDto {
  @IsOptional()
  @IsIn(['whatsapp', 'email'])
  channel?: 'whatsapp' | 'email';
}

export class SettingDto extends StoreDto {
  @IsOptional()
  @IsIn(['auto', 'ask', 'off'])
  mode?: 'auto' | 'ask' | 'off';

  // Checked against the automation's own choices (settingProblem).
  @IsOptional()
  @IsObject()
  config?: Record<string, unknown>;
}

export class ActItemDto {
  @IsUUID()
  id: string;

  @IsString()
  @MaxLength(16)
  step: string;
}

export class ActDto extends StoreDto {
  @IsIn(['email', 'sent', 'skip', 'close', 'keep', 'mark_sent'])
  action: 'email' | 'sent' | 'skip' | 'close' | 'keep' | 'mark_sent';

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_ITEMS)
  @ValidateNested({ each: true })
  @Type(() => ActItemDto)
  items: ActItemDto[];

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  message?: string;
}

export class UndoSkipDto extends StoreDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_ITEMS)
  @IsUUID(undefined, { each: true })
  ids: string[];
}

export class ShareOutDto extends StoreDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(30)
  @IsUUID(undefined, { each: true })
  people: string[];
}

export class MovedDto {
  @IsUUID()
  dealId: string;

  @IsOptional()
  @IsUUID()
  from: string | null;

  @IsUUID()
  to: string;
}

export class UndoShareOutDto extends StoreDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => MovedDto)
  moved: MovedDto[];
}
