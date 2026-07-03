import { BaseController } from "../../../../infrastructure/interceptor/base.controller";
import { PaymentLinksService } from "../../../../domains/billing/payment-links/payment-links.service";
import { PaystackService } from "../../../../domains/billing/payment/services/paystack.service";
declare class InitiatePaymentLinkDto {
    email: string;
    callbackUrl?: string;
}
export declare class StorefrontPaymentLinksController extends BaseController {
    private readonly paymentLinks;
    private readonly paystack;
    constructor(paymentLinks: PaymentLinksService, paystack: PaystackService);
    getByToken(token: string): Promise<{
        id: string;
        companyId: string;
        storeId: string;
        token: string;
        title: string;
        description: string | null;
        currency: string;
        amountMinor: number;
        status: "active" | "inactive";
        maxUses: number | null;
        usedCount: number;
        expiresAt: Date | null;
        createdByUserId: string | null;
        createdAt: Date;
        updatedAt: Date;
    }>;
    initiatePayment(token: string, dto: InitiatePaymentLinkDto): Promise<{
        status: any;
        message: any;
        data: {
            authorizationUrl: any;
            accessCode: any;
            reference: any;
        };
    }>;
    verifyPayment(token: string, reference: string): Promise<{
        provider: string;
        verified: boolean;
        reference: any;
        status: any;
        amount: number | null;
        currency: any;
        paidAt: any;
        channel: any;
        gatewayResponse: any;
        customer: any;
        authorization: any;
        raw: any;
    }>;
}
export {};
