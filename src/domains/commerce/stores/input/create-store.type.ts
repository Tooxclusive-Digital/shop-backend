export type CreateStoreInput = {
  name: string;
  storeEmail: string;
  slug: string;
  defaultCurrency?: string;
  defaultLocale?: string;
  isActive?: boolean;
  base64Image?: string;
  imageAltText?: string;
  removeImage?: boolean;
  supportedCurrencies?: string[];
  /** The store's address; becomes its primary domain. */
  domain?: string;
  /** Turns bookings on for the company (never off). */
  takesBookings?: boolean;
};
