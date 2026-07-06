"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.BankTransferEvidenceUploadedNotificationService = void 0;
const common_1 = require("@nestjs/common");
const resend_provider_1 = require("../resend.provider");
const bank_transfer_evidence_uploaded_html_1 = require("../templates/bank-transfer-evidence-uploaded.html");
let BankTransferEvidenceUploadedNotificationService = class BankTransferEvidenceUploadedNotificationService {
    constructor(resend) {
        this.resend = resend;
    }
    async sendEvidenceUploadedEmail(input) {
        try {
            const orderUrl = process.env.FRONTEND_URL
                ? `${process.env.FRONTEND_URL}/sales/orders/${input.orderId}`
                : undefined;
            await this.resend.client.emails.send({
                to: input.toEmail,
                from: 'noreply@mycenta.com',
                subject: `Action Needed — Bank Transfer Proof for Order ${input.orderNumber}`,
                html: (0, bank_transfer_evidence_uploaded_html_1.bankTransferEvidenceUploadedHtml)({
                    orderNumber: input.orderNumber,
                    amount: input.amount ?? 0,
                    currency: input.currency,
                    fileName: input.fileName,
                    storeName: input.storeName,
                    orderUrl,
                }),
            });
        }
        catch (error) {
            console.error('Failed to send bank transfer evidence uploaded email:', error);
            throw error;
        }
    }
};
exports.BankTransferEvidenceUploadedNotificationService = BankTransferEvidenceUploadedNotificationService;
exports.BankTransferEvidenceUploadedNotificationService = BankTransferEvidenceUploadedNotificationService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [resend_provider_1.ResendProvider])
], BankTransferEvidenceUploadedNotificationService);
//# sourceMappingURL=bank-transfer-evidence-uploaded.service.js.map