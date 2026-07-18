export type CreateStorefrontReviewInput = {
  rating: number;
  review: string;

  // Guest allowed
  name: string;
  email: string;

  // optional snapshot; frontend sends slug
  slug?: string;
};
