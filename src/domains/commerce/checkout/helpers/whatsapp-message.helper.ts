// Intl with no locale prints the raw ISO code instead of a symbol for
// currencies the default locale doesn't recognise — "NGN 90.00" rather
// than "₦90.00" — while common codes like USD/GBP happen to render
// either way. Pin a home locale per currency so the symbol resolves.
// Mirrors client/src/shared/utils/format-money.ts.
const CURRENCY_LOCALES: Record<string, string> = {
  NGN: 'en-NG',
  GHS: 'en-GH',
  KES: 'en-KE',
  ZAR: 'en-ZA',
  GBP: 'en-GB',
  USD: 'en-US',
  EUR: 'en-IE',
  CAD: 'en-CA',
  AUD: 'en-AU',
  PAB: 'es-PA',
};

function formatMoney(amount: number, currency: string): string {
  const value = Number.isFinite(amount) ? amount : 0;
  const code = (currency || 'NGN').toUpperCase();

  try {
    return new Intl.NumberFormat(CURRENCY_LOCALES[code], {
      style: 'currency',
      currency: code,
    }).format(value);
  } catch {
    // An unknown or malformed code throws rather than degrading, and a
    // WhatsApp order is the last step of a checkout — better a plain
    // "XYZ 29.00" than a failed order.
    return `${code} ${value.toFixed(2)}`;
  }
}

export interface WhatsAppOrderMessageItem {
  name: string;
  quantity: number;
  unitPrice: number;
}

export function buildWhatsAppOrderMessage(input: {
  storeName: string;
  reference: string;
  items: WhatsAppOrderMessageItem[];
  total: number;
  /** The order's own currency. Was hardcoded to NGN, so a merchant
   *  selling in any other currency saw their customers quoted naira. */
  currency: string;
  customerName: string;
  customerPhone?: string | null;
  // First item's image URL — WhatsApp auto-unfurls a link preview thumbnail
  // for it once the merchant opens the message (wa.me text links can't
  // attach media directly, this is the closest approximation).
  imageUrl?: string | null;
}): string {
  const lines = [
    `Hello! I'd like to order from ${input.storeName}`,
    `Order ref: ${input.reference}`,
    ...input.items.map(
      (item) =>
        `${item.name} x${item.quantity} — ${formatMoney(
          item.unitPrice,
          input.currency,
        )}`,
    ),
    `Total: ${formatMoney(input.total, input.currency)}`,
    `Name: ${input.customerName}`,
    ...(input.customerPhone ? [`Phone: ${input.customerPhone}`] : []),
    ...(input.imageUrl ? ['', input.imageUrl] : []),
  ];

  return lines.join('\n');
}

export function buildWhatsAppCheckoutUrl(
  merchantPhoneNumber: string,
  message: string,
): string {
  // merchantPhoneNumber is expected to already be E.164 (e.g. +2348012345678);
  // wa.me wants it digits-only, no leading +.
  const digitsOnly = merchantPhoneNumber.replace(/[^0-9]/g, '');
  return `https://wa.me/${digitsOnly}?text=${encodeURIComponent(message)}`;
}
