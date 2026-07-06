import { ResendProvider } from '../resend.provider';
type SendBankTransferEvidenceUploadedEmailInput = {
    toEmail: string;
    orderId: string;
    orderNumber: string;
    amount: number | null;
    currency: string;
    fileName: string;
    storeName?: string;
};
export declare class BankTransferEvidenceUploadedNotificationService {
    private readonly resend;
    constructor(resend: ResendProvider);
    sendEvidenceUploadedEmail(input: SendBankTransferEvidenceUploadedEmailInput): Promise<void>;
}
export {};
