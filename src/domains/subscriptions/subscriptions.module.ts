// src/domains/subscriptions/subscriptions.module.ts
import { Module } from '@nestjs/common';
import { SubscriptionInvoicePdfService } from './invoices/subscription-invoice-pdf.service';
import { SubscriptionInvoicingService } from './invoices/subscription-invoicing.service';
import { HttpModule } from '@nestjs/axios';
import { CreditModule } from 'src/domains/subscriptions/credits/credits.module';
import { SubscriptionPlansService } from './services/subscription-plans.service';
import { CompanySubscriptionsService } from './services/company-subscriptions.service';
import { CreditTopupService } from './services/credit-topup.service';
import { SubscriptionWebhookService } from './services/subscription-webhook.service';
import { SubscriptionCronService } from './services/subscription-cron.service';
import { BillingPaystackService } from './services/billing-paystack.service';
import { SubscriptionInvoicesService } from './services/subscription-invoices.service';
import { SubscriptionPaymentService } from './services/subscription-payment.service';
import { BillingSummaryService } from './services/billing-summary.service';
import { NotificationModule } from '../notification/notification.module';
import { AppleIapService } from './services/apple-iap.service';
import { AppleSubscriptionPaymentService } from './services/apple-subscription-payment.service';
import { AppleWebhookService } from './services/apple-webhook.service';
import { GoogleIapService } from './services/google-iap.service';
import { GoogleSubscriptionPaymentService } from './services/google-subscription-payment.service';
import { GoogleWebhookService } from './services/google-webhook.service';
import { PaystackAutoRenewService } from './services/paystack-auto-renew.service';
import { BillingRecipientsService } from './services/billing-recipients.service';

@Module({
  imports: [HttpModule, CreditModule, NotificationModule],
  providers: [
    SubscriptionInvoicePdfService,
    SubscriptionInvoicingService,
    SubscriptionPlansService,
    CompanySubscriptionsService,
    CreditTopupService,
    SubscriptionWebhookService,
    SubscriptionCronService,
    BillingPaystackService,
    SubscriptionInvoicesService,
    SubscriptionPaymentService,
    BillingSummaryService,
    AppleIapService,
    AppleSubscriptionPaymentService,
    AppleWebhookService,
    GoogleIapService,
    GoogleSubscriptionPaymentService,
    GoogleWebhookService, // ← new
    PaystackAutoRenewService,
    BillingRecipientsService,
  ],
  exports: [
    SubscriptionInvoicePdfService,
    SubscriptionInvoicingService,
    SubscriptionPlansService,
    CompanySubscriptionsService,
    CreditTopupService,
    SubscriptionWebhookService,
    BillingPaystackService,
    SubscriptionInvoicesService,
    SubscriptionPaymentService,
    BillingSummaryService,
    AppleIapService,
    AppleSubscriptionPaymentService,
    AppleWebhookService,
    GoogleIapService,
    GoogleSubscriptionPaymentService,
    GoogleWebhookService, // ← new
    PaystackAutoRenewService,
    BillingRecipientsService,
  ],
})
export class SubscriptionsModule {}
