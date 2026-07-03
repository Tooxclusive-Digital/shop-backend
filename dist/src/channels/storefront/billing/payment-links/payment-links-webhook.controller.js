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
var __param = (this && this.__param) || function (paramIndex, decorator) {
    return function (target, key) { decorator(target, key, paramIndex); }
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.PaymentLinksWebhookController = void 0;
const common_1 = require("@nestjs/common");
const base_controller_1 = require("../../../../infrastructure/interceptor/base.controller");
const payment_links_service_1 = require("../../../../domains/billing/payment-links/payment-links.service");
const paystack_service_1 = require("../../../../domains/billing/payment/services/paystack.service");
let PaymentLinksWebhookController = class PaymentLinksWebhookController extends base_controller_1.BaseController {
    constructor(paymentLinks, paystack) {
        super();
        this.paymentLinks = paymentLinks;
        this.paystack = paystack;
    }
    async handleWebhook(req, signature) {
        const rawBody = req.rawBody;
        const event = typeof rawBody === 'string'
            ? JSON.parse(rawBody)
            : JSON.parse(rawBody.toString('utf8'));
        if (event?.event !== 'charge.success') {
            return { received: true };
        }
        const data = event.data ?? {};
        const reference = data.reference ?? '';
        const metadata = data.metadata ?? {};
        const paymentLinkId = metadata.paymentLinkId ?? this.extractLinkId(reference);
        if (!paymentLinkId)
            return { received: true };
        const link = await this.paymentLinks.getByIdRaw(paymentLinkId);
        if (!link)
            return { received: true };
        const isValid = await this.paystack.validateWebhookForStore(rawBody, signature, link.companyId, link.storeId);
        if (!isValid)
            return { received: true };
        const amountMinor = typeof data.amount === 'number'
            ? data.amount
            : Math.round(Number(data.amount ?? 0));
        await this.paymentLinks.recordPayment({
            linkId: link.id,
            companyId: link.companyId,
            storeId: link.storeId,
            providerRef: reference,
            providerEventId: event.id ?? null,
            amountMinor,
            currency: data.currency ?? link.currency,
            paidAt: data.paid_at ?? null,
            email: data.customer?.email ?? null,
            meta: {
                channel: data.channel ?? null,
                gatewayResponse: data.gateway_response ?? null,
                authorization: data.authorization ?? null,
                customer: data.customer ?? null,
            },
        });
        return { received: true };
    }
    extractLinkId(reference) {
        const match = reference.match(/^pl_([0-9a-f-]{36})_/);
        return match?.[1] ?? null;
    }
};
exports.PaymentLinksWebhookController = PaymentLinksWebhookController;
__decorate([
    (0, common_1.Post)(),
    (0, common_1.HttpCode)(common_1.HttpStatus.OK),
    __param(0, (0, common_1.Req)()),
    __param(1, (0, common_1.Headers)('x-paystack-signature')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", Promise)
], PaymentLinksWebhookController.prototype, "handleWebhook", null);
exports.PaymentLinksWebhookController = PaymentLinksWebhookController = __decorate([
    (0, common_1.Controller)('webhooks/paystack/payment-links'),
    __metadata("design:paramtypes", [payment_links_service_1.PaymentLinksService,
        paystack_service_1.PaystackService])
], PaymentLinksWebhookController);
//# sourceMappingURL=payment-links-webhook.controller.js.map