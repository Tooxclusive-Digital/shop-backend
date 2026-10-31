export type SendBookingEmailVerificationInput = {
  toEmail: string;
  code: string;
  companyId?: string | null;
  storeId?: string | null;
  storeName?: string;
};
