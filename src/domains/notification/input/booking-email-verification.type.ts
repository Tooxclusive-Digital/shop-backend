export type SendBookingEmailVerificationInput = {
  toEmail: string;
  code: string;
  storeId?: string | null;
  storeName?: string;
};
