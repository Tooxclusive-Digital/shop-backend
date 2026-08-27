import { IsNotEmpty, IsString, IsUUID, MaxLength } from 'class-validator';

export class CreateAnnouncementDto {
  /**
   * Kept short deliberately — this becomes a push notification title, which
   * mobile OSes truncate well before this limit anyway.
   */
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  title: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  body: string;

  /** The admin_users row sending this — landing sends its session user id. */
  @IsUUID()
  sentBy: string;
}
