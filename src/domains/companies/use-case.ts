/**
 * What a merchant says they will use the platform for, asked at
 * registration.
 *
 * Not decoration: 'booking' grants the bookings entitlement on the
 * company's subscription, which is what surfaces the Bookings section
 * in the admin and the Services tab in the customiser. Kept here rather
 * than inline in a DTO so the registration path, the setup path and the
 * schema comment cannot drift apart.
 */
export const COMPANY_USE_CASES = [
  'online-store',
  'catalog',
  'booking',
  'subscriptions',
] as const;

export type CompanyUseCase = (typeof COMPANY_USE_CASES)[number];
