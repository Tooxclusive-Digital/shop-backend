import { IsEmail, IsNotEmpty, IsString } from 'class-validator';

export class WipeStoreDto {
  /** The store's slug, typed by hand to confirm. */
  @IsString()
  @IsNotEmpty()
  confirmSlug!: string;

  /** The support-app user wiping it, for the log. */
  @IsEmail()
  wipedBy!: string;
}
