import { IsArray, IsEnum, IsOptional, IsString, IsUUID } from 'class-validator';

export type SeoEntityType = 'product' | 'category' | 'blogPost';

export class GenerateSeoDto {
  @IsEnum(['product', 'category', 'blogPost'])
  entityType: SeoEntityType;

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
