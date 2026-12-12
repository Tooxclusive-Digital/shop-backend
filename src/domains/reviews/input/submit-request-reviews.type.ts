export type SubmitRequestReviewsInput = {
  /** How the reviews are signed; defaults to the name on the order. */
  name?: string;
  reviews: {
    productId?: string;
    serviceId?: string;
    rating: number;
    review?: string;
  }[];
};
