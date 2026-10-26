import {
  platformPostCategoryEnum,
  platformPostStatusEnum,
  platformPostHelpSectionEnum,
} from 'src/infrastructure/drizzle/schema';

export type PlatformPostCategory =
  (typeof platformPostCategoryEnum.enumValues)[number];
export type PlatformPostStatus =
  (typeof platformPostStatusEnum.enumValues)[number];
export type PlatformPostHelpSection =
  (typeof platformPostHelpSectionEnum.enumValues)[number];

export type CreatePlatformPostInput = {
  title: string;
  body: string;
  category: PlatformPostCategory;
  status: PlatformPostStatus;
  excerpt?: string | null;
  coverImageUrl?: string | null;
  seoTitle?: string | null;
  seoDescription?: string | null;
  helpSection?: PlatformPostHelpSection | null;
  helpOrder?: number;
  /** Sub-heading within the section; omitted on a PATCH keeps the current one. */
  helpGroup?: string | null;
  authorId: string;
};

export type UpdatePlatformPostInput = Omit<CreatePlatformPostInput, 'authorId'>;
