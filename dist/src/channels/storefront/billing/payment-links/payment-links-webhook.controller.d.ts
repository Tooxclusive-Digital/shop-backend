import { BaseController } from "../../../../infrastructure/interceptor/base.controller";
import { PaymentLinksService } from "../../../../domains/billing/payment-links/payment-links.service";
import { PaystackService } from "../../../../domains/billing/payment/services/paystack.service";
export declare class PaymentLinksWebhookController extends BaseController {
    private readonly paymentLinks;
    private readonly paystack;
    constructor(paymentLinks: PaymentLinksService, paystack: PaystackService);
    handleWebhook(req: any, signature: string): Promise<{
        received: boolean;
    }>;
    private extractLinkId;
}
