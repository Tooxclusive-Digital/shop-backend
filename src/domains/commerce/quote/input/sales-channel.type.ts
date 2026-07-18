// Quote-local sales-channel value space. Independent of the orders module's
// own list by design — keep quote's channels/ DTO @IsIn(SALES_CHANNELS) in sync
// with this list. Do NOT import the orders module's copy here.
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
