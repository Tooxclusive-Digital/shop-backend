export type SendBankTransferEvidenceUploadedEmailInput = {
  toEmail: string;
  orderId: string;
  orderNumber: string;
  amount: number | null;
  currency: string;
  fileName: string;
  storeName?: string;
};
