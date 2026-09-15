// src/company-settings/settings/onboarding.ts
import { CompanySettingSeed } from './types';

export const onboardingSettings: CompanySettingSeed[] = [
  // -----------------
  // Required onboarding steps
  // -----------------
  {
    key: 'onboarding.payment_setup_complete',
    value: false,
  },
  {
    key: 'onboarding.online_store_customization_complete',
    value: false,
  },
  {
    key: 'onboarding.shipping_setup_complete',
    value: false,
  },
  {
    key: 'onboarding.products_added_complete',
    value: false,
  },
  // Bookings-shaped equivalents of products_added and shipping_setup —
  // see getOnboardingChecklist, which returns one pair or the other.
  { key: 'onboarding.services_added_complete', value: false },
  { key: 'onboarding.availability_set_complete', value: false },

  // -----------------
  // Recommended / optional steps
  // -----------------
  {
    key: 'onboarding.checkout_review_complete',
    value: false,
  },
  {
    key: 'onboarding.tax_review_complete',
    value: false,
  },
  {
    key: 'onboarding.team_invite_complete',
    value: false,
  },
];
