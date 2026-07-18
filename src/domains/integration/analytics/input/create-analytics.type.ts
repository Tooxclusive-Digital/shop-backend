import { AnalyticsProvider } from '../analytics.providers';

export type CreateAnalyticsInput = {
  provider: AnalyticsProvider;

  /**
   * Public config safe for storefront
   * e.g. { containerId: "GTM-XXXX" } or { measurementId: "G-XXXX" } or { pixelId: "123" }
   */
  publicConfig?: Record<string, any>;

  /** Private config NEVER sent to storefront */
  privateConfig?: Record<string, any>;

  enabled?: boolean;
  requiresConsent?: boolean;

  /** Optional "label" for admin display */
  label?: string;
};
