import { PLATFORM_BRAND, esc, renderEmail, strong } from '../layout';

export interface SubscriptionInvoiceTemplateData {
  companyName: string;
  ownerName: string;
  planName: string;
  amountNGN: number;
  period: string; // e.g. "July 2026"
  daysUntilExpiry: number;
  /** Billing & Subscription page — where both actions live. */
  billingUrl?: string;
}

/**
 * Enterprise is invoiced and paid by transfer, so its call to action is
 * the invoice itself — the document a finance team raises a purchase
 * order against. Every other plan self-serves through Paystack, where
 * the invoice is a receipt issued after the fact and pointing at it
 * before payment would be pointing at nothing.
 */
const ENTERPRISE_PLAN_NAME = 'Enterprise';

function formatNGN(amount: number): string {
  return `₦${amount.toLocaleString('en-NG')}`;
}

export const subscriptionInvoiceHtml = (
  d: SubscriptionInvoiceTemplateData,
): string => {
  const enterprise = d.planName === ENTERPRISE_PLAN_NAME;
  const amount = formatNGN(d.amountNGN);
  const days = `${d.daysUntilExpiry} day${d.daysUntilExpiry === 1 ? '' : 's'}`;

  return renderEmail({
    brand: PLATFORM_BRAND,
    title: `Your ${d.planName} plan renewal`,
    preheader: `${amount} for your SalesCenta ${d.planName} plan, ${d.period}. Due within ${days}.`,
    eyebrow: d.companyName,
    headline: `Your ${d.planName} plan is due for renewal`,
    intro: enterprise
      ? `Hi ${esc(d.ownerName)}, the ${strong(d.planName)} plan for ${strong(d.companyName)} is due. Download the invoice for the payment details, our TIN and the VAT breakdown your finance team needs.`
      : `Hi ${esc(d.ownerName)}, the ${strong(d.planName)} plan for ${strong(d.companyName)} is due. Renew from Billing & Subscription to keep your account running. Your invoice appears there once the payment goes through.`,
    blocks: [
      {
        type: 'items',
        lines: [
          { name: esc(`${d.planName} plan`), detail: esc(d.period), amount },
        ],
        total: { label: 'Total due', amount },
      },
      {
        type: 'facts',
        rows: [{ label: 'Due within', value: esc(days), strong: true }],
      },
      d.billingUrl
        ? {
            type: 'button',
            label: enterprise ? 'Download invoice' : 'Renew now',
            href: d.billingUrl,
          }
        : {
            type: 'note',
            html: 'Go to Settings, then Billing & Subscription.',
          },
      {
        type: 'note',
        html: enterprise
          ? `Pay by bank transfer within ${esc(days)} to avoid your account being suspended, using your company name as the narration. Then reply to this email with your receipt or transfer reference. Payments are non-refundable once the billing period has started.`
          : `Renew within ${esc(days)} to avoid your account being suspended. Payments are non-refundable once the billing period has started.`,
      },
    ],
    footerNote: enterprise
      ? 'You’re getting this because your SalesCenta subscription is due. If you’ve already paid, send your receipt to billing@salescenta.com.'
      : 'You’re getting this because your SalesCenta subscription is due. If you’ve already renewed, you can ignore it.',
  });
};
