export type UpdateAnalyticsInput = {
  publicConfig?: Record<string, any>;
  privateConfig?: Record<string, any>;
  enabled?: boolean;
  requiresConsent?: boolean;
  label?: string;
};
