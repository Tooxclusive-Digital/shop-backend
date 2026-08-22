import { pgEnum } from 'drizzle-orm/pg-core';

// How a service's price is computed/displayed. 'custom' means "Enquire
// for pricing" — no bookable price on the storefront (isBookableOnline
// is typically false alongside this).
export const servicePricingTypeEnum = pgEnum('service_pricing_type', [
  'flat',
  'perPerson',
  'fromPrice',
  'custom',
]);

export const appointmentStatusEnum = pgEnum('appointment_status', [
  'pending',
  'confirmed',
  'cancelled',
  'completed',
  'no_show',
]);

export const appointmentSourceEnum = pgEnum('appointment_source', [
  'storefront',
  'admin',
]);

export type ServicePricingType =
  (typeof servicePricingTypeEnum.enumValues)[number];
export type AppointmentStatus =
  (typeof appointmentStatusEnum.enumValues)[number];
export type AppointmentSource =
  (typeof appointmentSourceEnum.enumValues)[number];

/**
 * What an add-on's text answer means.
 *
 * The meaning has to be declared rather than inferred from the label: a
 * merchant writing "Where are we coming to?" instead of "What's your
 * address" would otherwise leave the system unable to tell that the
 * answer is a place — and 'address' is what marks a booking as travel,
 * which keeps the merchant's own address out of the invite.
 */
export const addonResponseTypeEnum = pgEnum('addon_response_type', [
  'text',
  'address',
  'notes',
]);
