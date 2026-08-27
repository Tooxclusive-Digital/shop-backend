import {
  platformPostCategoryEnum,
  platformPostStatusEnum,
} from 'src/infrastructure/drizzle/schema';

export type PlatformPostCategory =
  (typeof platformPostCategoryEnum.enumValues)[number];
export type PlatformPostStatus =
  (typeof platformPostStatusEnum.enumValues)[number];

export type CreatePlatformPostInput = {
  title: string;
  body: string;
  category: PlatformPostCategory;
  status: PlatformPostStatus;
  excerpt?: string | null;
  coverImageUrl?: string | null;
  seoTitle?: string | null;
  seoDescription?: string | null;
  authorId: string;
};

export type UpdatePlatformPostInput = Omit<CreatePlatformPostInput, 'authorId'>;
