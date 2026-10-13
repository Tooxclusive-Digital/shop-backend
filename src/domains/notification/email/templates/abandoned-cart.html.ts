import { EmailBrand, esc, renderEmail, storeBrand } from '../layout';

export interface AbandonedCartTemplateData {
  storeName: string;
  brand?: EmailBrand;
  customerName?: string | null;
  cartTotal: string;
  currency: string;
  items: {
    name: string;
    quantity: number;
    unitPrice: string;
    imageUrl?: string | null;
  }[];
  recoveryUrl: string;
  abandonedAt?: string | null;
}

export const abandonedCartHtml = (d: AbandonedCartTemplateData): string => {
  const firstName = d.customerName?.trim().split(/\s+/)[0];
  return renderEmail({
    brand: d.brand ?? storeBrand(d.storeName),
    title: 'You left something behind',
    preheader: `Your cart at ${d.storeName} is saved. Finish your order before it sells out.`,
    headline: firstName
      ? `${firstName}, you left something behind`
      : 'You left something behind',
    intro: 'Your cart is saved and ready when you are.',
    blocks: [
      {
        type: 'items',
        lines: d.items.map((i) => ({
          name: esc(i.name),
          detail: `${i.quantity} × ${esc(i.unitPrice)}`,
          imageUrl: i.imageUrl,
        })),
        total: { label: 'Cart total', amount: d.cartTotal },
      },
      { type: 'button', label: 'Finish my order', href: d.recoveryUrl },
      { type: 'note', html: 'The link to your cart works for 48 hours.' },
    ],
    footerNote: `You’re getting this because you added items to your cart at ${esc(d.storeName)}. If it wasn’t you, you can ignore this email.`,
  });
};
