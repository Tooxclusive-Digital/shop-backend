import { ResendProvider } from '../resend.provider';
export interface AbandonedCartEmailPayload {
    to: string;
    storeName: string;
    customerName?: string | null;
    cartTotal: string;
    currency: string;
    items: {
        name: string;
        quantity: number;
        unitPrice: string;
        imageUrl?: string | null;
    }[];
    recoveryUrl: string;
    abandonedAt?: string | null;
}
export declare class AbandonedCartNotificationService {
    private readonly resend;
    constructor(resend: ResendProvider);
    sendRecoveryEmail(payload: AbandonedCartEmailPayload): Promise<void>;
}
