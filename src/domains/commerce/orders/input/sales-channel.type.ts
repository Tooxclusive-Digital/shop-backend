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
 * the till's ('pos'), which only a till sale gets.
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
 * Why an order's channel can't be changed, or null when it can. Only an
 * order entered by hand can change: there the channel is a label someone
 * picked, and a wrong pick would stay wrong in "sales by channel". A
 * website order (online, or WhatsApp checkout, both made by a checkout) or
 * a till sale keeps its channel, which says where it really happened and
 * which deleting, customer changes, till reports and stock holds rely on.
 */
export function channelLockedReason(order: {
  channel: string;
  checkoutId: string | null;
  status: string;
}): string | null {
  if (order.status === 'cancelled') {
    return 'The channel cannot be changed on a cancelled order';
  }
  if (order.channel === 'pos') return 'A till sale keeps its channel';
  if (order.checkoutId || order.channel === 'online') {
    return 'A website order keeps its channel';
  }
  return null;
}
