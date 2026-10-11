import { ServicePricingType } from 'src/infrastructure/drizzle/schema/booking/booking.enums';

export type CreateServiceInput = {
  storeId: string;
  categoryId?: string;

  name: string;
  slug?: string;
  description?: string;
  featuresHtml?: string;

  pricingType?: ServicePricingType;
  priceMinor?: number;
  priceSuffix?: string;

  depositPercent?: number;

  durationMinutes: number;
  bufferBeforeMinutes?: number;
  bufferAfterMinutes?: number;

  minLeadTimeHours?: number;
  maxAdvanceDays?: number;

  maxPartySize?: number;

  imageId?: string;
  /** Every photo in order; the first is the cover. */
  imageIds?: string[];

  sortOrder?: number;
  isActive?: boolean;
  isBookableOnline?: boolean;
};
