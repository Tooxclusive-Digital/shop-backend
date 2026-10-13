import { PLATFORM_BRAND, esc, renderEmail, strong } from '../layout';

export interface SubscriptionPastDueTemplateData {
  companyName: string;
  ownerName: string;
  planName: string;
  fixPaymentUrl: string;
  daysUntilExpiry: number;
}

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

  return renderEmail({
    brand: PLATFORM_BRAND,
    title: 'Your payment didn’t go through',
    preheader: `Your SalesCenta payment didn't go through. Your account will be suspended in ${days} unless it's sorted.`,
    eyebrow: d.companyName,
    headline: 'Your payment didn’t go through',
    intro: `${esc(d.ownerName)}, the payment for the ${strong(d.planName)} plan on ${strong(d.companyName)} failed.`,
    blocks: [
      {
        type: 'callout',
        tone: 'critical',
        title: `Your account will be suspended in ${days}`,
        html: enterprise
          ? 'Download the invoice from Billing & Subscription and pay by transfer before then. It has the payment details, our TIN and the VAT breakdown.'
          : 'Renew from Billing & Subscription before then to keep your account running.',
      },
      {
        type: 'button',
        label: enterprise ? 'Download invoice' : 'Renew now',
        href: d.fixPaymentUrl,
      },
    ],
    footerNote:
      'You’re getting this because a payment for your SalesCenta subscription failed.',
  });
};
