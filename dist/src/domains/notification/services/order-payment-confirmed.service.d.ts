import { ResendProvider } from '../resend.provider';
type SendOrderPaymentConfirmedEmailInput = {
    toEmail: string;
    orderNumber: string;
    amount: number | null;
    currency: string;
    method: 'bank_transfer' | 'gateway' | 'cash' | 'card_manual' | 'other';
    paidAt: string | null;
    storeName?: string;
};
export declare class OrderPaymentConfirmedNotificationService {
    private readonly resend;
    constructor(resend: ResendProvider);
    sendOrderPaymentConfirmedEmail(input: SendOrderPaymentConfirmedEmailInput): Promise<void>;
}
export {};
