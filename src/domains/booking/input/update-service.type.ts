import { ServicePricingType } from 'src/infrastructure/drizzle/schema/booking/booking.enums';

export type UpdateServiceInput = {
  categoryId?: string | null;

  name?: string;
  slug?: string;
  description?: string;
  featuresHtml?: string;

  pricingType?: ServicePricingType;
  priceMinor?: number | null;
  currency?: string;
  priceSuffix?: string;

  depositPercent?: number | null;

  durationMinutes?: number;
  bufferBeforeMinutes?: number;
  bufferAfterMinutes?: number;

  minLeadTimeHours?: number;
  maxAdvanceDays?: number;

  maxPartySize?: number;

  imageId?: string | null;

  sortOrder?: number;
  isActive?: boolean;
  isBookableOnline?: boolean;
};
