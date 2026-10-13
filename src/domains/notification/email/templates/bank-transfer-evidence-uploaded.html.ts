import { PLATFORM_BRAND, esc, renderEmail } from '../layout';
import { formatAmount } from './format';

export interface BankTransferEvidenceUploadedTemplateData {
  orderNumber: string;
  amount: number;
  currency: string;
  fileName: string;
  storeName?: string;
  orderUrl?: string;
}

/** To the store's team when a customer uploads proof of a transfer. */
export const bankTransferEvidenceUploadedHtml = (
  d: BankTransferEvidenceUploadedTemplateData,
): string => {
  const amount = formatAmount(d.amount, d.currency);
  return renderEmail({
    brand: PLATFORM_BRAND,
    title: `Check the transfer for ${d.orderNumber}`,
    preheader: `A customer sent proof of a ${amount} transfer for order ${d.orderNumber}.`,
    eyebrow: d.storeName,
    headline: 'Check a bank transfer',
    intro: `A customer uploaded proof of payment for order ${esc(d.orderNumber)}. Check it against your bank account, then confirm the payment so the order can go ahead.`,
    blocks: [
      {
        type: 'facts',
        rows: [
          { label: 'Order', value: esc(d.orderNumber) },
          { label: 'Amount', value: esc(amount), strong: true },
          { label: 'Proof', value: esc(d.fileName) },
        ],
      },
      d.orderUrl && {
        type: 'button',
        label: 'Review the transfer',
        href: d.orderUrl,
      },
      {
        type: 'note',
        html: 'Only confirm it once the money shows in your account. A screenshot alone isn’t proof that it arrived.',
      },
    ],
    footerNote: `You’re getting this because you get payment alerts for ${esc(d.storeName ?? 'your store')}.`,
  });
};
