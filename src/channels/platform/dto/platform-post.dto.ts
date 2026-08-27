import {
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';

const CATEGORIES = ['how_to', 'feature_update', 'testimonial'] as const;
const STATUSES = ['draft', 'published'] as const;

export class CreatePlatformPostDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(220)
  title: string;

  @IsString()
  @IsNotEmpty()
  body: string;

  @IsIn(CATEGORIES)
  category: (typeof CATEGORIES)[number];

  @IsIn(STATUSES)
  status: (typeof STATUSES)[number];

  @IsOptional()
  @IsString()
  @MaxLength(400)
  excerpt?: string;

  @IsOptional()
  @IsString()
  coverImageUrl?: string;

  @IsOptional()
  @IsString()
  @MaxLength(70)
  seoTitle?: string;

  @IsOptional()
  @IsString()
  @MaxLength(160)
  seoDescription?: string;

  /** The admin_users row authoring this — landing sends its session user id. */
  @IsUUID()
  authorId: string;
}

export class UpdatePlatformPostDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(220)
  title: string;

  @IsString()
  @IsNotEmpty()
  body: string;

  @IsIn(CATEGORIES)
  category: (typeof CATEGORIES)[number];

  @IsIn(STATUSES)
  status: (typeof STATUSES)[number];

  @IsOptional()
  @IsString()
  @MaxLength(400)
  excerpt?: string;

  @IsOptional()
  @IsString()
  coverImageUrl?: string;

  @IsOptional()
  @IsString()
  @MaxLength(70)
  seoTitle?: string;

  @IsOptional()
  @IsString()
  @MaxLength(160)
  seoDescription?: string;
}
