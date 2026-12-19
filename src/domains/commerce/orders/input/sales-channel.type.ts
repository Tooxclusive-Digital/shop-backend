// Orders-local sales-channel value space. Independent of the quote module's
// own list by design. Keep orders' channels/ DTO @IsIn(SALES_CHANNELS) in sync
// with this list. Do NOT import this from other modules.
export const SALES_CHANNELS = [
  'manual',
  'pos',
  'whatsapp',
  'instagram',
  'facebook',
  'tiktok',
  'chowdeck',
  'glovo',
  'jumia',
  'konga',
  'amazon',
] as const;

export type SalesChannel = (typeof SALES_CHANNELS)[number];

/**
 * The channels someone picks for an order they enter by hand: every one but
 * the till's ('pos'), which only a till sale gets (and can go back to, see
 * channelLockedReason).
 */
export const PICKABLE_CHANNELS = SALES_CHANNELS.filter(
  (c): c is Exclude<SalesChannel, 'pos'> => c !== 'pos',
);
export type PickableChannel = (typeof PICKABLE_CHANNELS)[number];

/** How a channel reads in an order's history. */
export const CHANNEL_LABELS: Record<string, string> = {
  online: 'Website',
  pos: 'Till',
  manual: 'Walk-in',
  whatsapp: 'WhatsApp',
  instagram: 'Instagram',
  facebook: 'Facebook',
  tiktok: 'TikTok',
  chowdeck: 'Chowdeck',
  glovo: 'Glovo',
  jumia: 'Jumia',
  konga: 'Konga',
  amazon: 'Amazon',
};

/**
 * Why an order's channel can't be changed (to `to`, when given), or null
 * when it can. The channel says where the customer came from, and a wrong
 * one would stay wrong in "sales by channel", so an order entered by hand
 * can be put right, and so can a till sale: a WhatsApp customer rung up at
 * the till (Tyler, 2026-12-19). What a till sale relies on (the till's
 * takings, customer changes) follows soldAtTill, which stays, and only a
 * till sale can go back to the till. A website order (online, or WhatsApp
 * checkout, both made by a checkout) keeps its channel: it says where the
 * sale really happened.
 */
export function channelLockedReason(
  order: {
    channel: string;
    checkoutId: string | null;
    status: string;
    soldAtTill: boolean;
  },
  to?: string,
): string | null {
  if (order.status === 'cancelled') {
    return 'The channel cannot be changed on a cancelled order';
  }
  if (!order.soldAtTill && (order.checkoutId || order.channel === 'online')) {
    return 'A website order keeps its channel';
  }
  if (to === 'pos' && !order.soldAtTill) {
    return 'Only a sale rung up at the till can have the Till channel';
  }
  return null;
}
