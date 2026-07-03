import { User } from "../../../common/types/user.type";
import { BaseController } from "../../../../../infrastructure/interceptor/base.controller";
import { PaystackSuccessDto } from '../dto/paystack-success.dto';
import { ListPaymentsQueryDto } from '../dto/payment-list.dto';
import { FinalizeBankTransferPaymentDto } from '../dto/finalize-bank-transfer.dto';
import { PaymentService } from "../../../../../domains/billing/payment/services/payment.service";
import { PaymentReceiptService } from "../../../../../domains/billing/payment/services/payment-receipt.service";
export declare class PaymentController extends BaseController {
    private readonly paymentsService;
    private readonly receipts;
    constructor(paymentsService: PaymentService, receipts: PaymentReceiptService);
    handlePaystackSuccess(user: User, dto: PaystackSuccessDto): Promise<{
        paymentId: string;
        alreadyProcessed: boolean;
        invoice?: undefined;
        receipt?: undefined;
    } | {
        invoice: {
            id: string;
            companyId: string;
            storeId: string | null;
            orderId: string | null;
            quoteRequestId: string | null;
            type: "invoice" | "credit_note";
            status: "draft" | "paid" | "issued" | "partially_paid" | "void";
            customerId: string | null;
            billingAddressId: string | null;
            shippingAddressId: string | null;
            customerSnapshot: unknown;
            supplierSnapshot: unknown;
            seriesId: string | null;
            sequenceNumber: number | null;
            number: string | null;
            issuedAt: Date | null;
            dueAt: Date | null;
            currency: string;
            exchangeRate: string | null;
            subtotalMinor: number;
            discountMinor: number;
            shippingMinor: number;
            taxMinor: number;
            adjustmentMinor: number;
            roundingMinor: number;
            totalMinor: number;
            paidMinor: number;
            balanceMinor: number;
            lockedAt: Date | null;
            voidedAt: Date | null;
            voidReason: string | null;
            meta: unknown;
            zohoOrganizationId: string | null;
            zohoContactId: string | null;
            zohoEstimateId: string | null;
            zohoEstimateNumber: string | null;
            zohoEstimateStatus: string | null;
            zohoInvoiceId: string | null;
            zohoInvoiceNumber: string | null;
            zohoInvoiceStatus: string | null;
            zohoSyncedAt: Date | null;
            zohoSyncError: string | null;
            zohoSentAt: Date | null;
            createdAt: Date;
            updatedAt: Date;
        };
        paymentId: string;
        receipt: any;
        alreadyProcessed: boolean;
    }>;
    listPayments(user: User, query: ListPaymentsQueryDto): Promise<{
        id: string;
        companyId: string;
        orderId: string | null;
        invoiceId: string | null;
        method: "pos" | "manual" | "bank_transfer" | "cash" | "gateway";
        status: "pending" | "succeeded" | "reversed";
        currency: string;
        amountMinor: number;
        reference: string | null;
        provider: string | null;
        providerRef: string | null;
        providerEventId: string | null;
        receivedAt: Date | null;
        confirmedAt: Date | null;
        createdByUserId: string | null;
        confirmedByUserId: string | null;
        meta: unknown;
        createdAt: Date;
        invoiceNumber: string | null;
        invoiceStatus: "draft" | "paid" | "issued" | "partially_paid" | "void" | null;
        invoiceMeta: unknown;
        customerSnapshot: unknown;
        supplierSnapshot: unknown;
        orderNumber: any;
        orderStatus: any;
    }[]>;
    listPendingOrderPaymentsForReview(user: User): Promise<{
        data: ({
            paymentId: string;
            orderId: string | null;
            amountMinor: number;
            currency: string;
            method: "pos" | "manual" | "bank_transfer" | "cash" | "gateway";
            status: "pending" | "succeeded" | "reversed";
            reference: string | null;
            createdAt: Date;
            orderNumber: any;
            orderStatus: any;
        } | {
            paymentId: string;
            orderId: string | null;
            amountMinor: number;
            currency: string;
            method: "pos" | "manual" | "bank_transfer" | "cash" | "gateway";
            status: "pending" | "succeeded" | "reversed";
            reference: string | null;
            createdAt: Date;
            orderNumber: any;
            orderStatus: any;
        })[];
    }>;
    getPendingOrderPaymentById(user: User, paymentId: string): Promise<{
        data: {
            paymentId: string;
            orderId: string | null;
            amountMinor: number;
            currency: string;
            method: "pos" | "manual" | "bank_transfer" | "cash" | "gateway";
            status: "pending" | "succeeded" | "reversed";
            reference: string | null;
            createdAt: Date;
            orderNumber: any;
            orderStatus: any;
        } | {
            paymentId: string;
            orderId: string | null;
            amountMinor: number;
            currency: string;
            method: "pos" | "manual" | "bank_transfer" | "cash" | "gateway";
            status: "pending" | "succeeded" | "reversed";
            reference: string | null;
            createdAt: Date;
            orderNumber: any;
            orderStatus: any;
        };
    }>;
    getPaymentEvidence(user: User, paymentId: string): Promise<{
        data: {
            id: string;
            companyId: string;
            paymentId: string;
            url: string;
            fileName: string;
            mimeType: string;
            sizeBytes: number | null;
            kind: string;
            note: string | null;
            uploadedByUserId: string | null;
            createdAt: Date;
        }[];
    }>;
    finalizePendingOrderBankTransferPayment(user: User, dto: {
        paymentId: string;
        reference?: string | null;
        evidenceRequired?: boolean;
    }): Promise<{
        data: {
            paymentId: any;
            receipt: {
                id: string;
                companyId: string;
                paymentId: string;
                invoiceId: string | null;
                orderId: string | null;
                invoiceNumber: string | null;
                orderNumber: string | null;
                sequenceNumber: number;
                receiptNumber: string;
                currency: string;
                amountMinor: number;
                pdfUrl: string | null;
                pdfStorageKey: string | null;
                method: "pos" | "manual" | "bank_transfer" | "cash" | "gateway";
                reference: string | null;
                customerSnapshot: unknown;
                storeSnapshot: unknown;
                meta: unknown;
                issuedAt: Date;
                createdByUserId: string | null;
                createdAt: Date;
                updatedAt: Date;
            };
            alreadyConfirmed: boolean;
            receiptId?: undefined;
        } | {
            paymentId: any;
            receiptId: any;
            receipt: any;
            alreadyConfirmed: boolean;
        };
    }>;
    finalizeBankTransfer(user: User, dto: FinalizeBankTransferPaymentDto): Promise<{
        data: {
            paymentId: any;
            receipt: {
                id: string;
                companyId: string;
                paymentId: string;
                invoiceId: string | null;
                orderId: string | null;
                invoiceNumber: string | null;
                orderNumber: string | null;
                sequenceNumber: number;
                receiptNumber: string;
                currency: string;
                amountMinor: number;
                pdfUrl: string | null;
                pdfStorageKey: string | null;
                method: "pos" | "manual" | "bank_transfer" | "cash" | "gateway";
                reference: string | null;
                customerSnapshot: unknown;
                storeSnapshot: unknown;
                meta: unknown;
                issuedAt: Date;
                createdByUserId: string | null;
                createdAt: Date;
                updatedAt: Date;
            };
            alreadyConfirmed: boolean;
            receiptId?: undefined;
        } | {
            paymentId: any;
            receiptId: any;
            receipt: any;
            alreadyConfirmed: boolean;
        };
    }>;
}
