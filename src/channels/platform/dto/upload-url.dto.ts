import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

export class UploadUrlDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  fileName: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(128)
  contentType: string;
}
