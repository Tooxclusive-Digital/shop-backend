function formatNGN(amount: number): string {
  return new Intl.NumberFormat('en-NG', {
    style: 'currency',
    currency: 'NGN',
  }).format(Number.isFinite(amount) ? amount : 0);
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
  customerName: string;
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
        `${item.name} x${item.quantity} — ${formatNGN(item.unitPrice)}`,
    ),
    `Total: ${formatNGN(input.total)}`,
    `Name: ${input.customerName}`,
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
