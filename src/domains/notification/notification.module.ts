import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { PasswordResetEmailService } from './services/password-reset.service';
import { InvitationService } from './services/invitation.service';
import { EmailVerificationService } from './services/email-verification.service';
import { EmployeeInvitationService } from './services/employee-invitation.service';
import { EmailQueueProcessor } from './services/email-queue.processor';
import { ContactNotificationService } from './services/contact-notification.service';
import { QuoteNotificationService } from './services/quote-notification.service';
import { ResendProvider } from './resend.provider';
import { OrderPaidAdminNotificationService } from './services/order-paid.service';
import { DispatchNotificationService } from './services/dispatch-notification.service';
import { FeedbackNotificationService } from './services/feedback-notification.service';
import { NotificationsService } from './services/notifications.service';
import { SubscriptionNotificationService } from './services/subscription-notification.service';
import { AbandonedCartNotificationService } from './services/abandoned-cart-notification.service';
import { OrderPaymentConfirmedNotificationService } from './services/order-payment-confirmed.service';
import { BankTransferEvidenceUploadedNotificationService } from './services/bank-transfer-evidence-uploaded.service';
import { CreditNotificationService } from './services/credit-notification.service';
import { OnboardingDripService } from './services/onboarding-drip.service';
import { StoresModule } from 'src/domains/commerce/stores/stores.module';

@Module({
  imports: [
    BullModule.registerQueue({
      name: 'emailQueue',
    }),
    StoresModule,
  ],
  providers: [
    ResendProvider,
    EmailQueueProcessor,
    NotificationsService,
    PasswordResetEmailService,
    InvitationService,
    EmailVerificationService,
    EmployeeInvitationService,
    EmailQueueProcessor,
    ContactNotificationService,
    QuoteNotificationService,
    OrderPaidAdminNotificationService,
    DispatchNotificationService,
    FeedbackNotificationService,
    SubscriptionNotificationService,
    AbandonedCartNotificationService,
    OrderPaymentConfirmedNotificationService,
    BankTransferEvidenceUploadedNotificationService,
    CreditNotificationService,
    OnboardingDripService,
  ],
  exports: [
    NotificationsService,
    PasswordResetEmailService,
    InvitationService,
    EmailVerificationService,
    EmployeeInvitationService,
    QuoteNotificationService,
    OrderPaidAdminNotificationService,
    DispatchNotificationService,
    FeedbackNotificationService,
    SubscriptionNotificationService,
    AbandonedCartNotificationService,
    OrderPaymentConfirmedNotificationService,
    BankTransferEvidenceUploadedNotificationService,
    CreditNotificationService,
    OnboardingDripService,
  ],
})
export class NotificationModule {}
