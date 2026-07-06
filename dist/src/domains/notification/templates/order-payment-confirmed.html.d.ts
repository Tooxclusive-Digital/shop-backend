export interface OrderPaymentConfirmedTemplateData {
    orderNumber: string;
    amount: number;
    currency: string;
    method: 'bank_transfer' | 'gateway' | 'cash' | 'card_manual' | 'other';
    paidAt: string | null;
    storeName?: string;
}
export declare const orderPaymentConfirmedHtml: (d: OrderPaymentConfirmedTemplateData) => string;
