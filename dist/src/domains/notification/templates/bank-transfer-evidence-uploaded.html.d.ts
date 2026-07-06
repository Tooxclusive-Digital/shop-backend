export interface BankTransferEvidenceUploadedTemplateData {
    orderNumber: string;
    amount: number;
    currency: string;
    fileName: string;
    storeName?: string;
    orderUrl?: string;
}
export declare const bankTransferEvidenceUploadedHtml: (d: BankTransferEvidenceUploadedTemplateData) => string;
