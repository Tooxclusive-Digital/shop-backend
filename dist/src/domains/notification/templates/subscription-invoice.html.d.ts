export interface SubscriptionInvoiceTemplateData {
    companyName: string;
    ownerName: string;
    planName: string;
    amountNGN: number;
    period: string;
    daysUntilExpiry: number;
}
export declare const subscriptionInvoiceHtml: (d: SubscriptionInvoiceTemplateData) => string;
