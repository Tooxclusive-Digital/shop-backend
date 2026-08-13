import { IsOptional, IsString, IsUUID } from 'class-validator';

export class GenerateCategoryContentDto {
  @IsUUID('7')
  storeId: string;

  @IsString()
  name: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsString()
  parentName?: string;
}
