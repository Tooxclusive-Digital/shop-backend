import type { BillingProvider } from 'src/infrastructure/drizzle/schema/enum.schema';
import { PLATFORM_BRAND, esc, renderEmail, strong } from '../layout';

export interface SubscriptionPastDueTemplateData {
  companyName: string;
  ownerName: string;
  planName: string;
  fixPaymentUrl: string;
  daysUntilExpiry: number;
  /** Paystack auto-renew couldn't charge the card. Sent once, when the
   *  renewal fails; the reminders that follow use the plain version. */
  cardDeclined?: boolean;
  /** Who charges them. Paystack unless said otherwise. */
  billedBy?: BillingProvider;
}

/**
 * Bought in the phone app: the store charges the card, and the web refuses
 * a second payment, so the only thing to do is check it over there.
 */
const APP_STORES = {
  apple: {
    name: 'the App Store',
    button: 'Check in the App Store',
    href: 'https://apps.apple.com/account/subscriptions',
  },
  google: {
    name: 'Google Play',
    button: 'Check in Google Play',
    href: 'https://play.google.com/store/account/subscriptions',
  },
};

/**
 * Enterprise pays by transfer against an invoice; every other plan
 * self-serves through Paystack. Same email, different action.
 */
const ENTERPRISE_PLAN_NAME = 'Enterprise';

export const subscriptionPastDueHtml = (
  d: SubscriptionPastDueTemplateData,
): string => {
  const enterprise = d.planName === ENTERPRISE_PLAN_NAME;
  const days = `${d.daysUntilExpiry} day${d.daysUntilExpiry === 1 ? '' : 's'}`;

  if (d.billedBy === 'apple' || d.billedBy === 'google') {
    const store = APP_STORES[d.billedBy];
    return renderEmail({
      brand: PLATFORM_BRAND,
      title: 'Your renewal hasn’t come through',
      preheader: `We haven't had your SalesCenta renewal from ${store.name} yet. Your account will be suspended in ${days} unless it's sorted.`,
      eyebrow: d.companyName,
      headline: 'Your renewal hasn’t come through',
      intro: `${esc(d.ownerName)}, we haven't had this period's payment for the ${strong(d.planName)} plan on ${strong(d.companyName)} from ${store.name}.`,
      blocks: [
        {
          type: 'callout',
          tone: 'critical',
          title: `Your account will be suspended in ${days}`,
          html: `Your plan is billed through ${store.name}, so check your payment method there. There's nothing to pay on SalesCenta.`,
        },
        { type: 'button', label: store.button, href: store.href },
      ],
      footerNote:
        'You’re getting this because a payment for your SalesCenta subscription hasn’t come through.',
    });
  }

  return renderEmail({
    brand: PLATFORM_BRAND,
    title: 'Your payment didn’t go through',
    preheader: `Your SalesCenta payment didn't go through. Your account will be suspended in ${days} unless it's sorted.`,
    eyebrow: d.companyName,
    headline: 'Your payment didn’t go through',
    intro: d.cardDeclined
      ? `${esc(d.ownerName)}, we couldn't charge your card for this period of the ${strong(d.planName)} plan on ${strong(d.companyName)}. Your bank may have declined it, or the card may have expired.`
      : `${esc(d.ownerName)}, the payment for the ${strong(d.planName)} plan on ${strong(d.companyName)} failed.`,
    blocks: [
      {
        type: 'callout',
        tone: 'critical',
        title: `Your account will be suspended in ${days}`,
        html: enterprise
          ? 'Download the invoice from Billing & Subscription and pay by transfer before then. It has the payment details, our TIN and the VAT breakdown.'
          : d.cardDeclined
            ? 'Pay from Billing & Subscription before then, with the same card or another one. Auto-renew carries on from there.'
            : 'Renew from Billing & Subscription before then to keep your account running.',
      },
      {
        type: 'button',
        label: enterprise
          ? 'Download invoice'
          : d.cardDeclined
            ? 'Pay now'
            : 'Renew now',
        href: d.fixPaymentUrl,
      },
    ],
    footerNote:
      'You’re getting this because a payment for your SalesCenta subscription failed.',
  });
};
