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
