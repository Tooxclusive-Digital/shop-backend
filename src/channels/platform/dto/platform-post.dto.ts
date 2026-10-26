import {
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
} from 'class-validator';
import { Type } from 'class-transformer';

const CATEGORIES = ['how_to', 'feature_update', 'testimonial'] as const;
const STATUSES = ['draft', 'published'] as const;
const HELP_SECTIONS = [
  'getting_started',
  'account',
  'store_setup',
  'products_inventory',
  'orders_sales',
  'payments_payouts',
  'bookings',
  'marketing_discounts',
  'analytics_reports',
  'team_permissions',
  'settings_integrations',
] as const;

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

  /**
   * Help-centre placement, only meaningful for `how_to`. `null` clears it and
   * withdraws the article from /help — distinct from omitting the field on a
   * PATCH, which leaves the current section alone.
   */
  @IsOptional()
  @IsIn([...HELP_SECTIONS, null])
  helpSection?: (typeof HELP_SECTIONS)[number] | null;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  helpOrder?: number;

  /**
   * Sub-heading within the help section ("Orders", "Till"). An empty string
   * or null clears it; leaving it out of a PATCH keeps the current one.
   */
  @IsOptional()
  @IsString()
  @MaxLength(80)
  helpGroup?: string | null;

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

  /**
   * Help-centre placement, only meaningful for `how_to`. `null` clears it and
   * withdraws the article from /help — distinct from omitting the field on a
   * PATCH, which leaves the current section alone.
   */
  @IsOptional()
  @IsIn([...HELP_SECTIONS, null])
  helpSection?: (typeof HELP_SECTIONS)[number] | null;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  helpOrder?: number;

  /**
   * Sub-heading within the help section ("Orders", "Till"). An empty string
   * or null clears it; leaving it out of a PATCH keeps the current one.
   */
  @IsOptional()
  @IsString()
  @MaxLength(80)
  helpGroup?: string | null;
}

/** A reader's answer to "Was this helpful?" on a help article. */
export class HelpArticleFeedbackDto {
  @IsBoolean()
  helpful: boolean;
}
