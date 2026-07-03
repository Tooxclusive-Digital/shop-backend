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
exports.AbandonedCartNotificationService = void 0;
const common_1 = require("@nestjs/common");
const resend_provider_1 = require("../resend.provider");
const abandoned_cart_html_1 = require("../templates/abandoned-cart.html");
let AbandonedCartNotificationService = class AbandonedCartNotificationService {
    constructor(resend) {
        this.resend = resend;
    }
    async sendRecoveryEmail(payload) {
        const data = {
            storeName: payload.storeName,
            customerName: payload.customerName ?? null,
            cartTotal: payload.cartTotal,
            currency: payload.currency,
            items: payload.items,
            recoveryUrl: payload.recoveryUrl,
            abandonedAt: payload.abandonedAt ?? null,
        };
        try {
            await this.resend.client.emails.send({
                to: [payload.to],
                from: `${payload.storeName} <noreply@mycenta.com>`,
                subject: `You left something in your cart`,
                html: (0, abandoned_cart_html_1.abandonedCartHtml)(data),
            });
        }
        catch (error) {
            console.error('[AbandonedCartNotification] Failed to send:', error?.message);
            throw error;
        }
    }
};
exports.AbandonedCartNotificationService = AbandonedCartNotificationService;
exports.AbandonedCartNotificationService = AbandonedCartNotificationService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [resend_provider_1.ResendProvider])
], AbandonedCartNotificationService);
//# sourceMappingURL=abandoned-cart-notification.service.js.map