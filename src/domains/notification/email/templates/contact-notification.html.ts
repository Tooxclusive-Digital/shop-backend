import { PLATFORM_BRAND, esc, mailto, renderEmail, tel } from '../layout';

export interface ContactNotificationTemplateData {
  storeName?: string | null;
  createdAt?: string | null;
  customerName?: string | null;
  customerEmail: string;
  phone?: string | null;
  company?: string | null;
  subject?: string | null;
  message: string;
  adminUrl?: string | null;
}

/** To the store's team when someone uses the storefront contact form. */
export const contactNotificationHtml = (
  d: ContactNotificationTemplateData,
): string => {
  const from = d.customerName || d.customerEmail;
  return renderEmail({
    brand: PLATFORM_BRAND,
    title: d.subject || 'New message',
    preheader: `${from}: ${d.subject || d.message.slice(0, 80)}`,
    eyebrow: d.storeName ?? undefined,
    headline: `New message from ${from}`,
    intro: d.subject ? `Subject: ${esc(d.subject)}` : undefined,
    blocks: [
      { type: 'quote', html: esc(d.message) },
      {
        type: 'facts',
        rows: [
          d.customerName && { label: 'Name', value: esc(d.customerName) },
          { label: 'Email', value: mailto(d.customerEmail) },
          d.phone && { label: 'Phone', value: tel(d.phone) },
          d.company && { label: 'Company', value: esc(d.company) },
          d.createdAt && { label: 'Sent', value: esc(d.createdAt) },
        ],
      },
      d.adminUrl && {
        type: 'button',
        label: 'View in dashboard',
        href: d.adminUrl,
      },
      { type: 'note', html: 'Reply to this email to answer them directly.' },
    ],
    footerNote: `You’re getting this because you get contact form messages for ${esc(d.storeName ?? 'your store')}.`,
  });
};
