export type UpsertQuoteBrandingInput = {
  storeId?: string | null;
  bannerUrl?: string | null;
  altPaymentMethod?: { label?: string; value?: string } | null;
  footerNote?: string | null;
};
