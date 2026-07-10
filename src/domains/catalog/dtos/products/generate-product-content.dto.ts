import { IsArray, IsOptional, IsString, IsUUID } from 'class-validator';

export class GenerateProductContentDto {
  @IsUUID('7')
  storeId: string;

  @IsString()
  name: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  categoryNames?: string[];
}
