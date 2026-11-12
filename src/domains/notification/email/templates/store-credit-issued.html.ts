import { EmailBrand, esc, renderEmail, storeBrand, strong } from '../layout';
import { contactLinks, money, reachUs } from './format';

export interface StoreCreditIssuedTemplateData {
  customerName?: string | null;
  storeName?: string;
  brand?: EmailBrand;
  currency?: string | null;
  locale?: string | null;
  /** What was added. */
  amountMinor: number;
  /** Their balance after it. */
  balanceMinor: number;
  /** Why, in the customer's words: "Return on order SO-1042". */
  reason: string;
  contactEmail?: string | null;
  contactPhone?: string | null;
}

export const storeCreditIssuedSubject = (
  d: Pick<
    StoreCreditIssuedTemplateData,
    'amountMinor' | 'currency' | 'locale' | 'storeName'
  >,
) =>
  `${money(d.amountMinor, d.currency || 'NGN', d.locale || 'en-NG')} store credit from ${d.storeName ?? 'us'}`;

/**
 * To a customer when the store keeps money it owes them as their store
 * credit (docs/store-credit/plan.md): a return, a dropped item, paying
 * too much, or added by hand.
 */
export const storeCreditIssuedHtml = (
  d: StoreCreditIssuedTemplateData,
): string => {
  const locale = d.locale || 'en-NG';
  const currency = d.currency || 'NGN';
  const amount = money(d.amountMinor, currency, locale);
  const balance = money(d.balanceMinor, currency, locale);
  const store = d.storeName ?? 'the store';
  const contact = contactLinks(d.contactEmail, d.contactPhone);
  const greeting = d.customerName?.trim()
    ? `Hi ${esc(d.customerName.trim())}, `
    : '';

  return renderEmail({
    brand: d.brand ?? storeBrand(d.storeName),
    title: 'Store credit added',
    preheader: `${amount} has been added to your store credit at ${store}.`,
    headline: 'You have store credit',
    intro: `${greeting}${esc(store)} has added ${strong(amount)} to your store credit. It’s yours to spend on your next purchase.`,
    blocks: [
      {
        type: 'facts',
        rows: [
          { label: 'Added', value: esc(amount) },
          { label: 'For', value: esc(d.reason) },
          { label: 'Your balance', value: esc(balance), strong: true },
        ],
      },
      { type: 'heading', text: 'How to use it' },
      {
        type: 'text',
        html: `Ask for it to be taken off your total when you next pay ${esc(store)}, in store or when you order with us.`,
      },
      { type: 'heading', text: 'Questions?' },
      { type: 'text', html: reachUs(contact, 'Reply to this email.') },
    ],
    footerNote: `You’re getting this because you shop with ${esc(store)}.`,
  });
};
