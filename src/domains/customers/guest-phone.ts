import { parsePhoneNumberFromString } from 'libphonenumber-js';

// NG default region because WhatsApp checkout only accepts Nigerian numbers today.
export function normalizeGuestPhone(raw: string): {
  e164: string;
  matchDigits: string[];
} {
  const parsed = parsePhoneNumberFromString(raw, 'NG');
  const e164 = parsed?.number ?? raw.trim();
  const digits = e164.replace(/\D/g, '');
  const national = parsed?.nationalNumber ?? digits;

  // Stored phones are compared digits-only, so "+234 803…", "0803…" and "803…" (POS keeps them as typed) all match.
  return {
    e164,
    matchDigits: [...new Set([digits, `0${national}`, national])],
  };
}
