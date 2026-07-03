"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.PaymentModule = void 0;
const common_1 = require("@nestjs/common");
const payment_service_1 = require("./services/payment.service");
const invoice_service_1 = require("../invoice/invoice.service");
const invoice_totals_service_1 = require("../invoice/invoice-totals.service");
const aws_service_1 = require("../../../infrastructure/aws/aws.service");
const payment_receipt_service_1 = require("./services/payment-receipt.service");
const api_keys_service_1 = require("../../iam/api-keys/api-keys.service");
const stores_service_1 = require("../../commerce/stores/stores.service");
const payment_methods_service_1 = require("./services/payment-methods.service");
const paystack_service_1 = require("./services/paystack.service");
const axios_1 = require("@nestjs/axios");
const notification_module_1 = require("../../notification/notification.module");
const loyalty_module_1 = require("../../loyalty/loyalty.module");
let PaymentModule = class PaymentModule {
};
exports.PaymentModule = PaymentModule;
exports.PaymentModule = PaymentModule = __decorate([
    (0, common_1.Module)({
        imports: [axios_1.HttpModule, loyalty_module_1.LoyaltyModule],
        providers: [
            payment_service_1.PaymentService,
            invoice_service_1.InvoiceService,
            invoice_totals_service_1.InvoiceTotalsService,
            aws_service_1.AwsService,
            payment_receipt_service_1.PaymentReceiptService,
            api_keys_service_1.ApiKeysService,
            stores_service_1.StoresService,
            payment_methods_service_1.PaymentMethodsService,
            paystack_service_1.PaystackService,
            notification_module_1.NotificationModule,
        ],
        exports: [
            payment_service_1.PaymentService,
            payment_methods_service_1.PaymentMethodsService,
            payment_receipt_service_1.PaymentReceiptService,
            paystack_service_1.PaystackService,
        ],
    })
], PaymentModule);
//# sourceMappingURL=payment.module.js.map