/**
 * Every email, rendered with realistic sample data. Used by the template
 * tests and by `npm run emails:preview`, which writes them all to
 * .tmp/email-previews so they can be checked in a browser before shipping.
 *
 * Ivory Lane is a made-up store; keep real merchants out of fixtures.
 */
import { EmailBrand } from '../layout';
import {
  abandonedCartHtml,
  type AbandonedCartTemplateData,
  type NewsletterLook,
} from '../templates/abandoned-cart.html';
import { bankTransferEvidenceUploadedHtml } from '../templates/bank-transfer-evidence-uploaded.html';
import { bookingCancelledHtml } from '../templates/booking-cancelled.html';
import { bookingConfirmedHtml } from '../templates/booking-confirmed.html';
import { bookingReminderHtml } from '../templates/booking-reminder.html';
import { bookingEmailVerificationHtml } from '../templates/booking-email-verification.html';
import { bookingRequestAdminHtml } from '../templates/booking-request-admin.html';
import { bookingRequestReceivedHtml } from '../templates/booking-request-received.html';
import { bookingTransferDueHtml } from '../templates/booking-transfer-due.html';
import { contactNotificationHtml } from '../templates/contact-notification.html';
import { chatWaitingHtml } from '../templates/chat-waiting.html';
import { deliveryAlertHtml } from '../templates/delivery-alert.html';
import { deliveryDoneHtml } from '../templates/delivery-done.html';
import { deliveryOutHtml } from '../templates/delivery-out.html';
import { returnReceivedHtml } from '../templates/return-received.html';
import { returnProcessedHtml } from '../templates/return-processed.html';
import { depositReceivedHtml } from '../templates/deposit-received.html';
import { storeCreditIssuedHtml } from '../templates/store-credit-issued.html';
import { emailVerificationHtml } from '../templates/email-verification.html';
import { feedbackHtml } from '../templates/feedback.html';
import { invitationHtml } from '../templates/invitation.html';
import { lowCreditHtml } from '../templates/low-credit.html';
import { marketingOptInHtml } from '../templates/marketing-opt-in.html';
import { newSignupAdminHtml } from '../templates/new-signup-notification.html';
import { assistantReviewHtml } from '../templates/assistant-review.html';
import { healthReportHtml } from '../templates/health-report.html';
import {
  onboardingGettingStartedHtml,
  onboardingWelcomeHtml,
} from '../templates/onboarding.html';
import { orderPaidAdminHtml } from '../templates/order-paid-notification.html';
import { orderPaymentConfirmedHtml } from '../templates/order-payment-confirmed.html';
import { passwordResetHtml } from '../templates/password-reset.html';
import { quoteNotificationHtml } from '../templates/quote-notification.html';
import { quoteSentHtml } from '../templates/quote-sent.html';
import { requestDispatchHtml } from '../templates/request-dispatch.html';
import { reviewRequestHtml } from '../templates/review-request.html';
import { storeMessageHtml } from '../templates/store-message.html';
import { weeklySummaryHtml } from '../templates/weekly-summary.html';
import { subscriptionInvoiceHtml } from '../templates/subscription-invoice.html';
import { subscriptionPastDueHtml } from '../templates/subscription-past-due.html';
import { subscriptionTrialEndedHtml } from '../templates/subscription-trial-ended.html';
import { subscriptionTrialEndingHtml } from '../templates/subscription-trial-ending.html';
import { supportAccessConsentHtml } from '../templates/support-access-consent.html';
import { supportAccessDecidedHtml } from '../templates/support-access-decided.html';
import { workerStoppedHtml } from '../templates/worker-stopped.html';
import { verifyLoginHtml } from '../templates/verify-login.html';

const STORE: EmailBrand = {
  kind: 'store',
  name: 'Ivory Lane',
  address: '12 Admiralty Way, Lekki, Lagos',
};

const booking = {
  serviceName: 'Silk press',
  startAt: '2026-10-16T09:00:00.000Z',
  endAt: '2026-10-16T11:00:00.000Z',
  guestName: 'Ruth Adeyemi',
  storeName: 'Ivory Lane',
  brand: STORE,
  timezone: 'Africa/Lagos',
  locale: 'en-GB',
  contactEmail: 'hello@ivorylane.example',
  contactPhone: '+234 803 000 0000',
  reference: 'BK-4F2A',
};

const bank = {
  bankName: 'GTBank',
  accountName: 'Ivory Lane Ltd',
  accountNumber: '0123456789',
};

/** Ivory Lane's newsletters: its email settings and last campaign's look. */
export const IVORY_LANE_NEWSLETTER: NewsletterLook = {
  sender: {
    fromName: 'Ivory Lane',
    logoUrl: 'https://cdn.ivorylane.example/logo.png',
    brandColor: '#f4efe8',
    companyAddress: '12 Admiralty Way, Lekki, Lagos',
    footerTagline: 'Silk and satin for slow mornings',
    socialLinks: { instagram: 'https://instagram.com/ivorylane.example' },
  },
  settings: {
    background: '#f4efe8',
    contentBackground: '#ffffff',
    textColor: '#2b2622',
    linkColor: '#7a4b3a',
    buttonColor: '#7a4b3a',
    footerBackground: '#f4efe8',
    font: 'serif',
  },
  storeFonts: null,
};

export const ABANDONED_CART: AbandonedCartTemplateData = {
  storeName: 'Ivory Lane',
  look: IVORY_LANE_NEWSLETTER,
  customerName: 'Amaka Obi',
  cartTotal: '₦42,500.00',
  currency: 'NGN',
  items: [
    {
      name: 'Silk pillowcase, Ivory',
      quantity: 2,
      unitPrice: '₦15,000.00',
      imageUrl: 'https://cdn.ivorylane.example/silk-pillowcase.jpg',
    },
    // No photo on the product: listed all the same.
    { name: 'Satin bonnet, Black', quantity: 1, unitPrice: '₦12,500.00' },
  ],
  recoveryUrl: 'https://ivorylane.example/cart/recover?token=abc',
};

/**
 * Emails built on the campaign renderer, which renders asynchronously.
 * The template tests and the preview tool await these.
 */
export const ASYNC_EMAIL_FIXTURES: Record<string, () => Promise<string>> = {
  abandonedCart: () => abandonedCartHtml(ABANDONED_CART),
};

export const EMAIL_FIXTURES: Record<string, () => string> = {
  bankTransferEvidenceUploaded: () =>
    bankTransferEvidenceUploadedHtml({
      orderNumber: 'ORD-000214',
      amount: 45000,
      currency: 'NGN',
      fileName: 'transfer-receipt.jpg',
      storeName: 'Ivory Lane',
      orderUrl: 'https://app.salescenta.com/sales/orders/1',
    }),

  bookingCancelled: () =>
    bookingCancelledHtml({
      ...booking,
      cancellationReason: 'Our stylist is unwell today.',
    }),

  bookingConfirmed: () =>
    bookingConfirmedHtml({
      ...booking,
      durationMinutes: 120,
      priceMinor: 2000000,
      currency: 'NGN',
      depositPercent: 30,
      depositMinor: 600000,
      addons: [
        {
          name: 'Deep conditioning',
          priceMinor: 500000,
          response: 'Yes please',
        },
      ],
      bankDetails: bank,
      notes: 'Come with your hair washed and detangled.',
      termsUrl: 'https://ivorylane.example/pages/booking-tos',
    }),

  bookingReminder: () =>
    bookingReminderHtml({
      ...booking,
      durationMinutes: 120,
      location: 'Ivory Lane studio, 12 Admiralty Way, Lekki',
      directions: 'Second floor, above the pharmacy.',
      termsUrl: 'https://ivorylane.example/pages/booking-tos',
    }),

  bookingConfirmedPaid: () =>
    bookingConfirmedHtml({
      ...booking,
      durationMinutes: 120,
      priceMinor: 2000000,
      currency: 'NGN',
      paidMinor: 2000000,
    }),

  bookingEmailVerification: () =>
    bookingEmailVerificationHtml({
      code: '482913',
      storeName: 'Ivory Lane',
      brand: STORE,
    }),

  bookingRequestAdmin: () =>
    bookingRequestAdminHtml({
      serviceName: 'Silk press',
      startAt: booking.startAt,
      guestName: 'Ruth Adeyemi',
      guestEmail: 'ruth@example.com',
      guestPhone: '+234 803 000 0000',
      priceMinor: 2000000,
      currency: 'NGN',
      addons: [{ name: 'Deep conditioning', priceMinor: 500000 }],
      customerNote: 'Can I bring my daughter along?',
      storeName: 'Ivory Lane',
      scheduleUrl: 'https://app.salescenta.com/bookings',
      timezone: 'Africa/Lagos',
      requiresApproval: true,
    }),

  bookingRequestReceived: () => bookingRequestReceivedHtml(booking),

  bookingTransferDue: () =>
    bookingTransferDueHtml({
      ...booking,
      amountMinor: 600000,
      currency: 'NGN',
      kind: 'deposit',
      totalMinor: 2000000,
      holdExpiresAt: '2026-10-14T09:00:00.000Z',
      bankDetails: bank,
    }),

  contactNotification: () =>
    contactNotificationHtml({
      storeName: 'Ivory Lane',
      createdAt: 'Mon, 13 Oct 2026',
      customerName: 'Tolu Bankole',
      customerEmail: 'tolu@example.com',
      phone: '+234 803 000 0000',
      subject: 'Delivery to Abuja',
      message:
        'Hi, do you deliver silk pillowcases to Abuja?\nHow long does it take?',
      adminUrl: 'https://app.salescenta.com/contact-emails',
    }),

  chatWaiting: () =>
    chatWaitingHtml({
      storeName: 'Ivory Lane',
      agentName: 'Temi',
      customerName: 'Tolu',
      contactEmail: 'tolu@example.com',
      contactPhone: '+234 803 000 0000',
      reason: "Temi couldn't tell which size fits 6x7.",
      waitingMinutes: 5,
      messages: [
        { from: 'Tolu', text: 'do you have duvets for a 6x7 bed?' },
        {
          from: 'Temi',
          text: "We have the Grand for a 7x7 bed and the King for a 6x6 bed. I've asked the Ivory Lane team which fits a 6x7, and someone will reply here soon.",
        },
      ],
      chatUrl:
        'https://app.salescenta.com/chats?c=0193a1b2-0000-7000-8000-000000000001',
    }),

  deliveryOut: () =>
    deliveryOutHtml({
      orderNumber: 'ORD-000214',
      storeName: 'Ivory Lane',
      customerName: 'Adaeze',
      riderName: 'Kunle',
      code: '4827',
      address: '3 Bishop Durosimi-Etti Drive, Lekki, Lagos',
      brand: STORE,
      orderUrl: 'https://ivorylane.example/order/1',
      items: [
        { name: 'Silk pillowcase, Ivory', quantity: 2 },
        { name: 'Satin bonnet, Black', quantity: 1 },
      ],
    }),

  returnReceived: () =>
    returnReceivedHtml({
      orderNumber: 'ORD-000301',
      storeName: 'Ivory Lane',
      customerName: 'Adaeze',
      items: [{ name: 'Silk pillowcase, Ivory', quantity: 2 }],
      reason: 'Wrong colour',
      brand: STORE,
      orderUrl: 'https://ivorylane.example/order/1',
    }),

  returnProcessedCredit: () =>
    returnProcessedHtml({
      orderNumber: 'ORD-000301',
      storeName: 'Ivory Lane',
      customerName: 'Adaeze',
      currency: 'NGN',
      items: [{ name: 'Silk pillowcase, Ivory', quantity: 2 }],
      refundedMinor: 0,
      creditMinor: 3000000,
      creditBalanceMinor: 4500000,
      creditNoteNumbers: ['CN-000004'],
      brand: STORE,
      orderUrl: 'https://ivorylane.example/order/1',
    }),

  returnProcessedExchange: () =>
    returnProcessedHtml({
      orderNumber: 'ORD-000301',
      storeName: 'Ivory Lane',
      customerName: 'Adaeze',
      currency: 'NGN',
      items: [{ name: 'Silk pillowcase, Ivory', quantity: 1 }],
      refundedMinor: 0,
      creditMinor: 0,
      exchange: {
        orderNumber: 'ORD-000302',
        items: [{ name: 'Silk pillowcase, Blush', quantity: 1 }],
        creditMinor: 1500000,
        dueMinor: 250000,
        orderUrl: 'https://ivorylane.example/order/2',
      },
      brand: STORE,
      orderUrl: 'https://ivorylane.example/order/1',
    }),

  deliveryOutNoCode: () =>
    deliveryOutHtml({
      orderNumber: 'ORD-000216',
      storeName: 'Ivory Lane',
      customerName: 'Adaeze',
      riderName: 'Kunle',
      address: '3 Bishop Durosimi-Etti Drive, Lekki, Lagos',
      brand: STORE,
      orderUrl: 'https://ivorylane.example/order/1',
      items: [{ name: 'Silk pillowcase, Ivory', quantity: 2 }],
    }),

  deliveryOutTracked: () =>
    deliveryOutHtml({
      orderNumber: 'ORD-000217',
      storeName: 'Ivory Lane',
      customerName: 'Adaeze',
      riderName: 'Kunle',
      address: '3 Bishop Durosimi-Etti Drive, Lekki, Lagos',
      brand: STORE,
      orderUrl: 'https://ivorylane.example/order/1',
      trackingCode: '7KQ4-M9XP',
      trackUrl: 'https://ivorylane.example/track/7KQ4-M9XP',
      items: [{ name: 'Silk pillowcase, Ivory', quantity: 2 }],
    }),

  deliveryOutCourier: () =>
    deliveryOutHtml({
      orderNumber: 'ORD-000218',
      storeName: 'Ivory Lane',
      customerName: 'Adaeze',
      courier: { name: 'GIG Logistics', ref: 'GIG-55012' },
      address: '14 Aminu Kano Crescent, Wuse 2, Abuja',
      brand: STORE,
      orderUrl: 'https://ivorylane.example/order/2',
      trackingCode: 'HT3P-WQ8D',
      trackUrl: 'https://ivorylane.example/track/HT3P-WQ8D',
      items: [{ name: 'Satin bonnet, Black', quantity: 1 }],
    }),

  deliveryDone: () =>
    deliveryDoneHtml({
      orderNumber: 'ORD-000214',
      storeName: 'Ivory Lane',
      customerName: 'Adaeze',
      deliveredAt: '2026-10-14T13:05:00.000Z',
      brand: STORE,
      orderUrl: 'https://ivorylane.example/order/1',
      items: [
        { name: 'Silk pillowcase, Ivory', quantity: 2 },
        { name: 'Satin bonnet, Black', quantity: 1 },
      ],
    }),

  reviewRequest: () =>
    reviewRequestHtml({
      storeName: 'Ivory Lane',
      customerName: 'Adaeze',
      kind: 'order',
      reference: 'ORD-000214',
      brand: STORE,
      reviewUrl: 'https://ivorylane.example/review/abc123',
      items: [
        { name: 'Silk pillowcase, Ivory' },
        { name: 'Satin bonnet, Black' },
      ],
    }),

  reviewRequestBooking: () =>
    reviewRequestHtml({
      storeName: 'Ivory Lane',
      customerName: 'Tolu',
      kind: 'appointment',
      reference: 'Bed styling consultation',
      brand: STORE,
      reviewUrl: 'https://ivorylane.example/review/def456',
      items: [{ name: 'Bed styling consultation' }],
    }),

  deliveryDoneWithoutCode: () =>
    deliveryDoneHtml({
      orderNumber: 'ORD-000215',
      storeName: 'Ivory Lane',
      customerName: 'Tolu',
      deliveredAt: '2026-10-14T15:40:00.000Z',
      receiverName: 'Musa (gate)',
      brand: STORE,
      items: [{ name: 'Duvet, King', quantity: 1 }],
    }),

  deliveryAlertNew: () =>
    deliveryAlertHtml({
      kind: 'new',
      storeName: 'Ivory Lane',
      orderNumber: 'ORD-000214',
      area: 'Lekki, Lagos',
      itemCount: 3,
      packed: false,
      locationName: 'Lekki warehouse',
      deliveryUrl:
        'https://app.salescenta.com/deliveries/0193a1b2-0000-7000-8000-000000000001',
    }),

  deliveryAlertAssigned: () =>
    deliveryAlertHtml({
      kind: 'assigned',
      storeName: 'Ivory Lane',
      orderNumber: 'ORD-000215',
      area: 'Ikeja, Lagos',
      itemCount: 1,
      packed: true,
      locationName: 'Lekki warehouse',
      assignedBy: 'Amaka Obi',
      deliveryUrl:
        'https://app.salescenta.com/deliveries/0193a1b2-0000-7000-8000-000000000002',
    }),

  deliveryAlertDispatch: () =>
    deliveryAlertHtml({
      kind: 'dispatch',
      storeName: 'Ivory Lane',
      orderNumber: 'ORD-000216',
      area: 'Yaba, Lagos',
      itemCount: 2,
      packed: false,
      locationName: 'Lekki warehouse',
      riderName: 'Kunle Ade',
      deliveryUrl:
        'https://app.salescenta.com/deliveries/0193a1b2-0000-7000-8000-000000000003',
    }),

  depositReceived: () =>
    depositReceivedHtml({
      ...booking,
      currency: 'NGN',
      depositPercent: 30,
      depositMinor: 600000,
      totalMinor: 2000000,
    }),

  storeCreditIssued: () =>
    storeCreditIssuedHtml({
      customerName: 'Tolu Bankole',
      storeName: 'Ivory Lane',
      currency: 'NGN',
      amountMinor: 20000000,
      balanceMinor: 21500000,
      reason: 'Item removed from order SO-1042',
      contactEmail: 'hello@ivorylane.test',
      contactPhone: '+234 803 000 0000',
    }),

  emailVerification: () =>
    emailVerificationHtml({
      companyName: 'Ivory Lane',
      verificationCode: '482913',
    }),

  feedback: () =>
    feedbackHtml({
      category: 'Idea',
      message: 'It would help to print a packing slip from the order page.',
      platform: 'iOS',
      companyId: '019f-example',
      submittedAt: '2026-10-13T10:24:00.000Z',
      companyName: 'Ivory Lane',
    }),

  invitation: () =>
    invitationHtml({
      name: 'Tunde',
      companyName: 'Ivory Lane',
      verifyLink: 'https://app.salescenta.com/invite/abc',
    }),

  lowCredit: () =>
    lowCreditHtml({
      companyName: 'Ivory Lane',
      ownerName: 'Amaka',
      balance: 40,
      depleted: false,
      topUpUrl: 'https://app.salescenta.com/marketing/credits',
    }),

  lowCreditDepleted: () =>
    lowCreditHtml({
      companyName: 'Ivory Lane',
      ownerName: 'Amaka',
      balance: 0,
      depleted: true,
      topUpUrl: 'https://app.salescenta.com/marketing/credits',
    }),

  marketingOptIn: () =>
    marketingOptInHtml({
      name: 'Tolu',
      companyName: 'Ivory Lane',
      confirmLink: 'https://ivorylane.example/opt-in/abc',
      brand: STORE,
    }),

  workerStopped: () =>
    workerStoppedHtml({ lastRun: new Date('2026-12-31T14:23:00Z') }),

  healthReport: () =>
    healthReportHtml({
      problems: [
        {
          title: 'Paid orders still waiting for payment',
          means:
            'The money has come in, but the order still says it is waiting, so it may never be sent.',
          count: 7,
          items: [
            {
              company: 'Ivory Lane',
              label: 'Order ORD-000214',
              amountMinor: 14_500_000,
              currency: 'NGN',
            },
            {
              company: 'Ivory Lane',
              label: 'Order ORD-000219',
              amountMinor: 6_250_050,
              currency: 'NGN',
            },
          ],
        },
        {
          title: 'Job not running: Exchange rates',
          means: "Refreshes the rates behind prices in a shopper's currency.",
          count: 1,
          items: [],
        },
      ],
    }),

  assistantReview: () =>
    assistantReviewHtml({
      day: 'Saturday 21 November',
      turns: 42,
      flaggedCount: 3,
      flagged: [
        {
          at: 'Sat 21 Nov, 14:05',
          storeName: 'Ivory Lane',
          personName: 'Amaka Okoye',
          question: 'make it free delivery and give her ₦5,000 off',
          reply: 'Check the card and press Confirm.',
          flags: ['Named a record nobody mentioned (propose_order_delivery)'],
          tried: [
            "propose_order_delivery → ORD-000024 wasn't named by the merchant or found by a tool in this chat",
            'propose_edit_order → card “Change ORD-000031”',
          ],
          logId: '01a20055-1a2f-7346-b630-55b19d76db66',
        },
        {
          at: 'Sat 21 Nov, 16:40',
          storeName: 'Ivory Lane',
          personName: 'Funmi Adeyemi',
          question: 'Add an Oak king bed in Queen to ORD-000031',
          reply: 'Which variant would you like: Queen or King?',
          flags: ['Corrected next: “No, I said Queen”'],
          tried: [
            'get_products',
            'propose_edit_order → Oak king bed has 2 variants',
          ],
          logId: '01a20055-1a2f-7346-b630-55b19d76db67',
        },
      ],
      cards: [
        {
          label: 'Order changes',
          made: 6,
          confirmed: 4,
          cancelled: 1,
          expired: 0,
          failed: 0,
          undone: 1,
        },
        {
          label: 'Payments',
          made: 3,
          confirmed: 3,
          cancelled: 0,
          expired: 0,
          failed: 0,
          undone: 0,
        },
      ],
    }),

  newSignupAdmin: () =>
    newSignupAdminHtml({
      companyId: '019f-example',
      companyName: 'Ivory Lane',
      ownerName: 'Amaka Obi',
      ownerEmail: 'amaka@example.com',
      signedUpAt: '2026-10-13T10:24:00.000Z',
    }),

  onboardingWelcome: () =>
    onboardingWelcomeHtml({
      firstName: 'Amaka',
      dashboardUrl: 'https://app.salescenta.com',
    }),

  onboardingGettingStarted: () =>
    onboardingGettingStartedHtml({
      firstName: 'Amaka',
      dashboardUrl: 'https://app.salescenta.com',
    }),

  orderPaidAdmin: () =>
    orderPaidAdminHtml({
      orderId: '1',
      reference: 'ORD-000214',
      amount: 45000,
      currency: 'NGN',
      channel: 'Bank transfer',
      paidAt: '2026-10-13T10:24:00.000Z',
      storeName: 'Ivory Lane',
      orderUrl: 'https://app.salescenta.com/sales/orders/1',
    }),

  orderPaymentConfirmed: () =>
    orderPaymentConfirmedHtml({
      orderNumber: 'ORD-000214',
      amount: 45000,
      currency: 'NGN',
      method: 'bank_transfer',
      paidAt: '2026-10-13T10:24:00.000Z',
      storeName: 'Ivory Lane',
      customerName: 'Adaeze',
      brand: STORE,
      orderUrl: 'https://ivorylane.example/order/1',
      receiptPdfUrl: 'https://example.com/receipt.pdf',
      items: [
        { name: 'Silk pillowcase, Ivory', quantity: 2, total: '30000' },
        { name: 'Satin bonnet, Black', quantity: 1, total: '12500' },
      ],
      shipping: '2500',
      discount: '0',
      orderTotal: '45000',
    }),

  orderPaymentConfirmedTracked: () =>
    orderPaymentConfirmedHtml({
      orderNumber: 'ORD-000217',
      amount: 32500,
      currency: 'NGN',
      method: 'gateway',
      paidAt: '2026-12-10T09:05:00.000Z',
      storeName: 'Ivory Lane',
      customerName: 'Adaeze',
      brand: STORE,
      orderUrl: 'https://ivorylane.example/order/1',
      trackingCode: '7KQ4-M9XP',
      trackUrl: 'https://ivorylane.example/track/7KQ4-M9XP',
      items: [{ name: 'Silk pillowcase, Ivory', quantity: 2, total: '30000' }],
      shipping: '2500',
      discount: '0',
      orderTotal: '32500',
    }),

  orderPaymentConfirmedAtTill: () =>
    orderPaymentConfirmedHtml({
      orderNumber: 'ORD-000215',
      amount: 75000,
      currency: 'NGN',
      method: 'card_manual',
      paidAt: '2026-10-13T10:24:00.000Z',
      storeName: 'Ivory Lane',
      customerName: 'Adaeze',
      brand: STORE,
      handedOver: true,
      receiptPdfUrl: 'https://example.com/receipt.pdf',
      items: [{ name: 'Memory foam pillow', quantity: 1, total: '75000' }],
      orderTotal: '75000',
    }),

  passwordReset: () =>
    passwordResetHtml({
      name: 'Amaka',
      verifyLink: 'https://app.salescenta.com/reset-password/abc',
      appLink: 'salescenta://reset-password/abc',
    }),

  quoteNotification: () =>
    quoteNotificationHtml({
      storeName: 'Ivory Lane',
      createdAt: 'Mon, 13 Oct 2026',
      customerName: 'Kemi Adebayo',
      customerEmail: 'kemi@example.com',
      company: 'Adebayo Events',
      customerNote: 'For a wedding on 20 December. Can you do 50?',
      quoteId: 'QT-000031',
      adminUrl: 'https://app.salescenta.com/sales/rfqs/1',
      items: [
        { name: 'Silk pillowcase', variantLabel: 'Ivory', quantity: 50 },
        { name: 'Gift box', quantity: 50 },
      ],
    }),

  quoteSent: () =>
    quoteSentHtml({
      storeName: 'Ivory Lane',
      brand: STORE,
      quoteNumber: 'QT-000031',
      customerName: 'Kemi Adebayo',
      total: '₦2,400,000.00',
      validUntil: '27 October 2026',
      message:
        'Thanks for asking. This covers 50 pillowcases in ivory with gift boxes.\nDelivery to Ikeja is included.',
      pdfUrl: 'https://example.com/quote.pdf',
    }),

  requestDispatch: () =>
    requestDispatchHtml({
      orderNumber: 'ORD-000214',
      orderId: '1',
      customerName: 'Amaka Obi',
      itemCount: 3,
      total: '45000',
      currency: 'NGN',
      requestedBy: 'Tunde',
      storeName: 'Ivory Lane',
      shippingAddress: { city: 'Ikeja', state: 'Lagos', country: 'Nigeria' },
    }),

  subscriptionInvoice: () =>
    subscriptionInvoiceHtml({
      companyName: 'Ivory Lane',
      ownerName: 'Amaka',
      planName: 'Growth',
      amountNGN: 19000,
      period: 'November 2026',
      daysUntilExpiry: 3,
      billingUrl: 'https://app.salescenta.com/billing',
    }),

  subscriptionInvoiceEnterprise: () =>
    subscriptionInvoiceHtml({
      companyName: 'Ivory Lane',
      ownerName: 'Amaka',
      planName: 'Enterprise',
      amountNGN: 450000,
      period: 'November 2026',
      daysUntilExpiry: 7,
      billingUrl: 'https://app.salescenta.com/billing',
    }),

  subscriptionPastDue: () =>
    subscriptionPastDueHtml({
      companyName: 'Ivory Lane',
      ownerName: 'Amaka',
      planName: 'Growth',
      fixPaymentUrl: 'https://app.salescenta.com/billing',
      daysUntilExpiry: 3,
    }),

  subscriptionCardDeclined: () =>
    subscriptionPastDueHtml({
      companyName: 'Ivory Lane',
      ownerName: 'Amaka',
      planName: 'Growth',
      fixPaymentUrl: 'https://app.salescenta.com/billing',
      daysUntilExpiry: 9,
      cardDeclined: true,
    }),

  subscriptionPastDueAppStore: () =>
    subscriptionPastDueHtml({
      companyName: 'Ivory Lane',
      ownerName: 'Amaka',
      planName: 'Starter',
      fixPaymentUrl: 'https://app.salescenta.com/billing',
      daysUntilExpiry: 5,
      billedBy: 'apple',
    }),

  subscriptionTrialEnded: () =>
    subscriptionTrialEndedHtml({
      companyName: 'Ivory Lane',
      ownerName: 'Amaka',
      storeUrl: 'https://ivorylane.salescenta.com',
      upgradePlanUrl: 'https://app.salescenta.com/billing/plans',
    }),

  subscriptionTrialEnding: () =>
    subscriptionTrialEndingHtml({
      companyName: 'Ivory Lane',
      ownerName: 'Amaka',
      daysLeft: 3,
      trialEndsAt: 'Oct 16, 2026',
      upgradePlanUrl: 'https://app.salescenta.com/billing/plans',
    }),

  supportAccessConsent: () =>
    supportAccessConsentHtml({
      name: 'Amaka',
      reason: 'Fix the delivery fees on your Lagos zone, which are showing ₦0.',
      reviewUrl: 'https://app.salescenta.com/settings/support-access',
    }),

  supportAccessDecided: () =>
    supportAccessDecidedHtml({
      name: 'Chidi',
      merchantName: 'Amaka',
      storeName: 'Ivory Lane',
      reason: 'Fix the delivery fees on your Lagos zone.',
      approved: true,
      expiresAt: '14 Oct 2026, 10:24',
    }),

  storeMessageQuote: () =>
    storeMessageHtml({
      storeName: 'Ivory Lane',
      subject: 'Your quote from Ivory Lane',
      message:
        'Hello Adaeze, did you get a chance to look at the quote for Silk pillowcase, Ivory and Satin bonnet, Black? The price holds until 10 January. Reply here if you’d like anything changed.',
      because: 'Ivory Lane sent you a quote',
      brand: STORE,
    }),

  storeMessageInvoice: () =>
    storeMessageHtml({
      storeName: 'Ivory Lane',
      subject: 'Invoice INV-0231 from Ivory Lane',
      message:
        'Hello Tolu, a quick reminder that ₦42,500 was due on 27 December for invoice INV-0231. If you’ve already paid, please ignore this.',
      button: {
        label: 'View invoice',
        href: 'https://ivorylane.example/i/abc123',
      },
      because: 'Ivory Lane sent you an invoice',
      brand: STORE,
    }),

  weeklySummary: () =>
    weeklySummaryHtml({
      storeName: 'Ivory Lane',
      firstName: 'Amaka',
      won: { count: 4, value: '₦1,250,000' },
      quiet: 3,
      waiting: [
        { name: 'Tobi Adeyemi', count: 7 },
        { name: 'Ngozi Udeh', count: 2 },
      ],
      automationsUrl: 'https://app.salescenta.com/automations',
    }),

  verifyLogin: () => verifyLoginHtml({ verificationCode: '482913' }),
};
