import { EmailBrand, esc, renderEmail, storeBrand } from '../layout';
import { money } from './format';

export interface ReturnProcessedTemplateData {
  orderNumber: string;
  storeName?: string;
  customerName?: string | null;
  currency: string;
  locale?: string;
  /** What came back. */
  items: { name: string; quantity: number; imageUrl?: string | null }[];
  /** Refunded to the customer. */
  refundedMinor: number;
  /** Put on their store credit by this return. */
  creditMinor: number;
  /** Their store credit balance afterwards. */
  creditBalanceMinor?: number | null;
  /** Credit notes against the order's invoice (attached as PDFs). */
  creditNoteNumbers?: string[];
  /** The replacement order, when something was exchanged. */
  exchange?: {
    orderNumber: string;
    items: { name: string; quantity: number; imageUrl?: string | null }[];
    /** The returned items' value taken off it. */
    creditMinor: number;
    /** What's left to pay; 0 when the return covered it. */
    dueMinor: number;
    orderUrl?: string | null;
  } | null;
  brand?: EmailBrand;
  orderUrl?: string | null;
}

export const returnProcessedSubject = (d: {
  orderNumber: string;
  storeName?: string;
  exchange?: { dueMinor: number } | null;
}) =>
  d.exchange && d.exchange.dueMinor > 0
    ? `Your exchange is ready to pay for`
    : d.storeName
      ? `Your ${d.storeName} return is complete`
      : `Your return for ${d.orderNumber} is complete`;

/**
 * To the customer once a return is processed: what they got for it, in
 * one email. A refund, store credit (with the balance) and an exchange
 * (what it cost after the returned items, and what's left to pay).
 */
export const returnProcessedHtml = (d: ReturnProcessedTemplateData): string => {
  const name = d.customerName?.trim();
  const store = d.storeName ?? 'the store';
  const locale = d.locale || 'en-NG';
  const fmt = (minor: number) => money(minor, d.currency || 'NGN', locale);
  const ex = d.exchange ?? null;
  const outcomes = [
    d.refundedMinor > 0 && `a refund of ${fmt(d.refundedMinor)}`,
    d.creditMinor > 0 && `${fmt(d.creditMinor)} store credit`,
    ex && 'an exchange',
  ].filter(Boolean) as string[];
  const joined =
    outcomes.length > 1
      ? `${outcomes.slice(0, -1).join(', ')} and ${outcomes[outcomes.length - 1]}`
      : outcomes[0];

  return renderEmail({
    brand: d.brand ?? storeBrand(d.storeName),
    title: 'Your return is complete',
    preheader: joined
      ? `Your return on order ${d.orderNumber}: ${joined}.`
      : `Your return on order ${d.orderNumber} is complete.`,
    eyebrow: `Order ${d.orderNumber}`,
    headline: 'Your return is complete',
    intro: `${name ? `Hi ${esc(name)}, we’ve` : 'We’ve'} finished your return${joined ? `. You get ${esc(joined)}.` : '.'}`,
    blocks: [
      {
        type: 'items',
        lines: d.items.map((i) => ({
          name: esc(i.name),
          detail: `× ${i.quantity}`,
          imageUrl: i.imageUrl ?? null,
        })),
      },
      (d.refundedMinor > 0 || d.creditMinor > 0) && {
        type: 'facts',
        rows: [
          d.refundedMinor > 0 && {
            label: 'Refunded',
            value: esc(fmt(d.refundedMinor)),
          },
          d.creditMinor > 0 && {
            label: 'Store credit',
            value: esc(fmt(d.creditMinor)),
          },
          d.creditMinor > 0 &&
            d.creditBalanceMinor != null && {
              label: 'Your balance',
              value: esc(fmt(d.creditBalanceMinor)),
            },
        ],
      },
      !!d.creditNoteNumbers?.length && {
        type: 'facts',
        rows: [
          {
            label:
              d.creditNoteNumbers.length === 1 ? 'Credit note' : 'Credit notes',
            value: esc(d.creditNoteNumbers.join(', ')),
          },
        ],
      },
      d.creditMinor > 0 && {
        type: 'note',
        html: `Your store credit comes off your next order with ${esc(store)}.`,
      },
      ex && { type: 'heading', text: `Your exchange: order ${ex.orderNumber}` },
      ex && {
        type: 'items',
        lines: ex.items.map((i) => ({
          name: esc(i.name),
          detail: `× ${i.quantity}`,
          imageUrl: i.imageUrl ?? null,
        })),
        summary: [
          ex.creditMinor > 0 && {
            label: 'Covered by your return',
            amount: `−${esc(fmt(ex.creditMinor))}`,
          },
        ],
        total: {
          label: ex.dueMinor > 0 ? 'Left to pay' : 'To pay',
          amount: esc(fmt(ex.dueMinor)),
        },
      },
      ex &&
        ex.orderUrl && {
          type: 'button',
          label:
            ex.dueMinor > 0 ? 'Pay for your exchange' : 'View your exchange',
          href: ex.orderUrl,
        },
      !ex &&
        d.orderUrl && {
          type: 'button',
          label: 'View your order',
          href: d.orderUrl,
        },
      {
        type: 'note',
        html: 'Questions about your return? Reply to this email.',
      },
    ],
    footerNote: `You’re getting this because you ordered from ${esc(store)}.`,
  });
};
