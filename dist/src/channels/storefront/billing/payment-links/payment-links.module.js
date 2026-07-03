"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.StorefrontPaymentLinksModule = void 0;
const common_1 = require("@nestjs/common");
const payment_links_controller_1 = require("./payment-links.controller");
const payment_links_webhook_controller_1 = require("./payment-links-webhook.controller");
const payment_links_module_1 = require("../../../../domains/billing/payment-links/payment-links.module");
const payment_module_1 = require("../../../../domains/billing/payment/payment.module");
let StorefrontPaymentLinksModule = class StorefrontPaymentLinksModule {
};
exports.StorefrontPaymentLinksModule = StorefrontPaymentLinksModule;
exports.StorefrontPaymentLinksModule = StorefrontPaymentLinksModule = __decorate([
    (0, common_1.Module)({
        imports: [payment_links_module_1.PaymentLinksModule, payment_module_1.PaymentModule],
        controllers: [
            payment_links_controller_1.StorefrontPaymentLinksController,
            payment_links_webhook_controller_1.PaymentLinksWebhookController,
        ],
    })
], StorefrontPaymentLinksModule);
//# sourceMappingURL=payment-links.module.js.map