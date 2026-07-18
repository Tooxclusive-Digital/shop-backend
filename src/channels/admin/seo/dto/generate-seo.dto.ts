import { IsArray, IsEnum, IsOptional, IsString, IsUUID } from 'class-validator';

export class GenerateSeoDto {
  @IsEnum(['product', 'category', 'blogPost'])
  entityType: 'product' | 'category' | 'blogPost';

  @IsUUID('7')
  storeId: string;

  // product / category
  @IsOptional()
  @IsString()
  name?: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  categoryNames?: string[];

  // blogPost
  @IsOptional()
  @IsString()
  title?: string;

  @IsOptional()
  @IsString()
  excerpt?: string;

  @IsOptional()
  @IsString()
  content?: string;
}
