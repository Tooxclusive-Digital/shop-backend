import { IsString, MaxLength } from 'class-validator';

export class PreparePhotoDto {
  /** The photo's address, or its key in the bucket. */
  @IsString()
  @MaxLength(2000)
  photo: string;
}
