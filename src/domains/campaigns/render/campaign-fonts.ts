import type { FontChoice } from '../content/campaign-content';

/** The storefront's fonts, as CSS stacks from its theme. */
export type StoreFonts = {
  /** Body text, e.g. "Plus Jakarta Sans, ui-sans-serif, sans-serif". */
  sans?: string | null;
  heading?: string | null;
};

export type EmailFonts = {
  body: string;
  heading: string;
  /** Google Fonts to load, by family name. */
  load: string[];
};

const SANS = "'Helvetica Neue', Helvetica, Arial, sans-serif";
const SERIF = "Georgia, 'Times New Roman', Times, serif";

// Installed on most computers and phones: named, never fetched.
const SYSTEM = new Set([
  'arial',
  'helvetica',
  'helvetica neue',
  'georgia',
  'times',
  'times new roman',
  'verdana',
  'tahoma',
  'trebuchet ms',
  'courier',
  'courier new',
  'segoe ui',
]);

// Names for "whatever the device has", which say nothing about the store.
const GENERIC = new Set([
  'serif',
  'sans-serif',
  'monospace',
  'cursive',
  'system-ui',
  'ui-serif',
  'ui-sans-serif',
  'ui-monospace',
  'ui-rounded',
  '-apple-system',
  'blinkmacsystemfont',
]);

// A family name that is safe inside CSS and an MJML attribute.
const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9 \-]{0,60}$/;

/**
 * A theme's font stack as one an email can use: the store's font first,
 * then the nearest everyday font. Inboxes that don't load web fonts
 * (Gmail, Outlook) show that one instead. Null when the theme names no
 * particular font.
 */
export function storeFontStack(
  stack?: string | null,
): { stack: string; google: string | null } | null {
  const families = (stack ?? '')
    .split(',')
    .map((f) => f.trim().replace(/^['"]|['"]$/g, ''))
    .filter(Boolean);
  const first = families[0];
  if (!first || !SAFE_NAME.test(first)) return null;
  const key = first.toLowerCase();
  if (GENERIC.has(key)) return null;

  const lower = families.map((f) => f.toLowerCase());
  const serif = lower.includes('serif') || lower.includes('ui-serif');
  const fallback = serif ? SERIF : SANS;

  return {
    stack: `'${first}', ${fallback}`,
    google: SYSTEM.has(key) ? null : first,
  };
}

/** The fonts an email uses, from the merchant's choice and the store's theme. */
export function emailFonts(
  choice: FontChoice,
  store?: StoreFonts | null,
): EmailFonts {
  if (choice === 'serif') return { body: SERIF, heading: SERIF, load: [] };
  if (choice !== 'store') return { body: SANS, heading: SANS, load: [] };

  const body = storeFontStack(store?.sans);
  const heading = storeFontStack(store?.heading) ?? body;
  const load = [
    ...new Set([body?.google, heading?.google].filter((f): f is string => !!f)),
  ];
  return {
    body: body?.stack ?? SANS,
    heading: heading?.stack ?? body?.stack ?? SANS,
    load,
  };
}

/** Google's stylesheet for one family, in the weights the email uses. */
export function googleFontHref(family: string): string {
  const name = encodeURIComponent(family).replace(/%20/g, '+');
  return `https://fonts.googleapis.com/css2?family=${name}:ital,wght@0,400;0,600;0,700;1,400&display=swap`;
}
