import {
  IsBoolean,
  IsIn,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';

/**
 * Where in the admin the merchant was when they asked. Optional and purely
 * a hint — clients that don't send it (e.g. older mobile builds) get exactly
 * the behaviour they got before this existed.
 */
export class PageContextDto {
  /**
   * Semantic label, not a raw route — e.g. 'dashboard_overview',
   * 'orders_list', 'product_detail'. Deliberately not an enum: an admin
   * build newer than the backend can send a page this version has never
   * heard of, and an unknown label is still useful context for the model.
   */
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  page: string;

  /** The record on screen, when the page is showing one. */
  @IsOptional()
  @IsUUID()
  entityId?: string;
}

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

  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => PageContextDto)
  pageContext?: PageContextDto;

  /** The chat to carry on (the person's own, from the last 90 days). */
  @IsOptional()
  @IsUUID()
  sessionId?: string;

  /**
   * Start a new chat. With neither this nor sessionId, the latest chat from
   * the last 24 hours carries on: what older clients (the app) get.
   */
  @IsOptional()
  @IsBoolean()
  newSession?: boolean;

  /** The location the admin is showing, named in the assistant's context. */
  @IsOptional()
  @IsUUID()
  locationId?: string;
}
