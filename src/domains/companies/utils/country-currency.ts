// Maps a signup/store-setup country (free-text, matches the admin's
// MARKET_COUNTRIES picker) to the currency that market should default to.
// Mirrors the currency codes already offered in the admin's store-currency
// picker (general-settings.config.ts's currencyOptions).
const COUNTRY_CURRENCIES: Record<string, string> = {
  Nigeria: 'NGN',
  'United States': 'USD',
  'United Kingdom': 'GBP',
  Canada: 'CAD',
  Australia: 'AUD',
  'South Africa': 'ZAR',
  Ghana: 'GHS',
  Kenya: 'KES',
  Ireland: 'EUR',
};

export function currencyForCountry(country: string | undefined | null): string {
  if (!country) return 'USD';
  return COUNTRY_CURRENCIES[country] ?? 'USD';
}
