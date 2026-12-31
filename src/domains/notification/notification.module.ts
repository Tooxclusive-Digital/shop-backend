import { CompanySettingsModule } from 'src/domains/company-settings/company-settings.module';
import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { StoresModule } from 'src/domains/commerce/stores/stores.module';
import { StorefrontConfigModule } from 'src/domains/storefront-config/storefront-config.module';

// Grouped by delivery channel — email/ (Resend + BullMQ queue + HTML
// templates), in-app/ (the notifications table), push/ (Expo transport
// and device tokens). See each folder's index.ts for its exports.
import { ResendProvider } from './email/resend.provider';
import { EmailSenderService } from './email/services/email-sender.service';
import { SendingDomainsService } from './email/services/sending-domains.service';
import { EmailBrandingService } from './email/services/email-branding.service';
import { EmailQueueProcessor } from './email/email-queue.processor';
import { PasswordResetEmailService } from './email/services/password-reset.service';
import { InvitationService } from './email/services/invitation.service';
import { EmailVerificationService } from './email/services/email-verification.service';
import { EmployeeInvitationService } from './email/services/employee-invitation.service';
import { ContactNotificationService } from './email/services/contact-notification.service';
import { QuoteNotificationService } from './email/services/quote-notification.service';
import { QuoteSentNotificationService } from './email/services/quote-sent.service';
import { OrderPaidAdminNotificationService } from './email/services/order-paid.service';
import { DispatchNotificationService } from './email/services/dispatch-notification.service';
import { FeedbackNotificationService } from './email/services/feedback-notification.service';
import { SubscriptionNotificationService } from './email/services/subscription-notification.service';
import { AbandonedCartNotificationService } from './email/services/abandoned-cart-notification.service';
import { ReviewRequestNotificationService } from './email/services/review-request-notification.service';
import { StoreMessageService } from './email/services/store-message.service';
import { WeeklySummaryEmailService } from './email/services/weekly-summary.service';
import { OrderPaymentConfirmedNotificationService } from './email/services/order-payment-confirmed.service';
import { BankTransferEvidenceUploadedNotificationService } from './email/services/bank-transfer-evidence-uploaded.service';
import { BookingConfirmedNotificationService } from './email/services/booking-confirmed.service';
import { BookingReminderNotificationService } from './email/services/booking-reminder.service';
import { BookingCancelledNotificationService } from './email/services/booking-cancelled.service';
import { DepositReceivedNotificationService } from './email/services/deposit-received.service';
import { StoreCreditIssuedNotificationService } from './email/services/store-credit-issued.service';
import { BookingRequestAdminNotificationService } from './email/services/booking-request-admin.service';
import { BookingRequestReceivedNotificationService } from './email/services/booking-request-received.service';
import { BookingTransferDueNotificationService } from './email/services/booking-transfer-due.service';
import { BookingEmailVerificationNotificationService } from './email/services/booking-email-verification.service';
import { CreditNotificationService } from './email/services/credit-notification.service';
import { OnboardingDripService } from './email/services/onboarding-drip.service';
import { NewSignupAdminNotificationService } from './email/services/new-signup.service';

import { NotificationsService } from './in-app/notifications.service';
import { ChatWaitingEmailService } from './email/services/chat-waiting.service';
import { DeliveryEmailsService } from './email/services/delivery-emails.service';
import { ReturnEmailsService } from './email/services/return-emails.service';
import { AssistantReviewEmailService } from './email/services/assistant-review-email.service';
import { HealthReportEmailService } from './email/services/health-report-email.service';

import { PushSenderService } from './push/push-sender.service';
import { NotificationPreferencesService } from './preferences/notification-preferences.service';
import { DeviceTokensService } from './push/device-tokens.service';
import { RealtimeNotificationsService } from './realtime/realtime-notifications.service';

const emailServices = [
  ResendProvider,
  SendingDomainsService,
  EmailSenderService,
  EmailBrandingService,
  EmailQueueProcessor,
  PasswordResetEmailService,
  InvitationService,
  EmailVerificationService,
  EmployeeInvitationService,
  ContactNotificationService,
  QuoteNotificationService,
  QuoteSentNotificationService,
  OrderPaidAdminNotificationService,
  DispatchNotificationService,
  FeedbackNotificationService,
  SubscriptionNotificationService,
  AbandonedCartNotificationService,
  ReviewRequestNotificationService,
  OrderPaymentConfirmedNotificationService,
  BankTransferEvidenceUploadedNotificationService,
  BookingConfirmedNotificationService,
  BookingReminderNotificationService,
  BookingCancelledNotificationService,
  DepositReceivedNotificationService,
  StoreCreditIssuedNotificationService,
  BookingRequestAdminNotificationService,
  BookingRequestReceivedNotificationService,
  BookingTransferDueNotificationService,
  BookingEmailVerificationNotificationService,
  CreditNotificationService,
  OnboardingDripService,
  NewSignupAdminNotificationService,
  ChatWaitingEmailService,
  AssistantReviewEmailService,
  HealthReportEmailService,
  DeliveryEmailsService,
  ReturnEmailsService,
  StoreMessageService,
  WeeklySummaryEmailService,
];

const inAppServices = [NotificationsService];

const pushServices = [PushSenderService, DeviceTokensService];

const realtimeServices = [RealtimeNotificationsService];

// Who gets which notification by email and push (people's choices and
// each store's email list).
const preferenceServices = [NotificationPreferencesService];

@Module({
  imports: [
    BullModule.registerQueue({
      name: 'emailQueue',
    }),
    StoresModule,
    StorefrontConfigModule,
    // The payment email checks the Deliveries plugin for a tracking number.
    CompanySettingsModule,
  ],
  providers: [
    ...emailServices,
    ...inAppServices,
    ...pushServices,
    ...realtimeServices,
    ...preferenceServices,
  ],
  // ResendProvider and EmailQueueProcessor stay internal — consumers
  // send mail through the individual services, not the transport.
  exports: [
    ...emailServices.filter(
      (s) => s !== ResendProvider && s !== EmailQueueProcessor,
    ),
    ...inAppServices,
    ...pushServices,
    ...realtimeServices,
    ...preferenceServices,
  ],
})
export class NotificationModule {}
