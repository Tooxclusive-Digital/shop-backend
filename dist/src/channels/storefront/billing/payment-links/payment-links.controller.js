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
exports.StorefrontPaymentLinksController = void 0;
const common_1 = require("@nestjs/common");
const class_validator_1 = require("class-validator");
const base_controller_1 = require("../../../../infrastructure/interceptor/base.controller");
const payment_links_service_1 = require("../../../../domains/billing/payment-links/payment-links.service");
const paystack_service_1 = require("../../../../domains/billing/payment/services/paystack.service");
const nanoid_1 = require("nanoid");
class InitiatePaymentLinkDto {
}
__decorate([
    (0, class_validator_1.IsEmail)(),
    __metadata("design:type", String)
], InitiatePaymentLinkDto.prototype, "email", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", String)
], InitiatePaymentLinkDto.prototype, "callbackUrl", void 0);
let StorefrontPaymentLinksController = class StorefrontPaymentLinksController extends base_controller_1.BaseController {
    constructor(paymentLinks, paystack) {
        super();
        this.paymentLinks = paymentLinks;
        this.paystack = paystack;
    }
    getByToken(token) {
        return this.paymentLinks.getByToken(token);
    }
    async initiatePayment(token, dto) {
        const link = await this.paymentLinks.getByToken(token);
        const reference = `pl_${link.id}_${(0, nanoid_1.nanoid)(8)}`;
        const result = await this.paystack.initializeTransaction({
            companyId: link.companyId,
            storeId: link.storeId,
            email: dto.email,
            amount: link.amountMinor / 100,
            currency: link.currency,
            reference,
            callbackUrl: dto.callbackUrl,
            metadata: {
                paymentLinkId: link.id,
                paymentLinkToken: link.token,
                paymentLinkTitle: link.title,
            },
        });
        return result;
    }
    async verifyPayment(token, reference) {
        const link = await this.paymentLinks.getByToken(token);
        const result = await this.paystack.verifyTransaction(link.companyId, link.storeId, reference);
        return result;
    }
};
exports.StorefrontPaymentLinksController = StorefrontPaymentLinksController;
__decorate([
    (0, common_1.Get)(':token'),
    __param(0, (0, common_1.Param)('token')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], StorefrontPaymentLinksController.prototype, "getByToken", null);
__decorate([
    (0, common_1.Post)(':token/pay'),
    __param(0, (0, common_1.Param)('token')),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, InitiatePaymentLinkDto]),
    __metadata("design:returntype", Promise)
], StorefrontPaymentLinksController.prototype, "initiatePayment", null);
__decorate([
    (0, common_1.Get)(':token/verify'),
    __param(0, (0, common_1.Param)('token')),
    __param(1, (0, common_1.Query)('reference')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, String]),
    __metadata("design:returntype", Promise)
], StorefrontPaymentLinksController.prototype, "verifyPayment", null);
exports.StorefrontPaymentLinksController = StorefrontPaymentLinksController = __decorate([
    (0, common_1.Controller)('/storefront/payment-links'),
    __metadata("design:paramtypes", [payment_links_service_1.PaymentLinksService,
        paystack_service_1.PaystackService])
], StorefrontPaymentLinksController);
//# sourceMappingURL=payment-links.controller.js.map