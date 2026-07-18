export type UpdateReviewInput = {
  isApproved?: boolean;

  // optional edit tools (useful for moderation)
  rating?: number;
  review?: string;
  moderationNote?: string;
};
