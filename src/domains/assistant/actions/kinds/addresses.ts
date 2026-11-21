import { eq } from 'drizzle-orm';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { companies } from 'src/infrastructure/drizzle/schema';

export type AddressIn = {
  line1: string;
  line2: string | null;
  city: string;
  state: string | null;
  country: string;
};

export const text = (v: unknown, max = 255) =>
  typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined;

/** The address the model sent, with the business's country if none. */
export async function addressArg(
  database: db,
  companyId: string,
  raw: unknown,
): Promise<AddressIn | { error: string } | null> {
  if (!raw || typeof raw !== 'object') return null;
  const a = raw as Record<string, unknown>;
  const line1 = text(a.line1 ?? a.street);
  const city = text(a.city, 100);
  if (!line1 || !city) {
    return {
      error:
        'An address needs at least its street (line1) and city. Ask for whichever is missing.',
    };
  }
  let country = text(a.country, 100);
  if (!country) {
    const [co] = await database
      .select({ country: companies.country })
      .from(companies)
      .where(eq(companies.id, companyId))
      .limit(1)
      .execute();
    country = countryName(co?.country) ?? undefined;
  }
  if (!country) return { error: 'Which country is the address in?' };
  return {
    line1,
    line2: text(a.line2) ?? null,
    city,
    state: text(a.state, 100) ?? null,
    country,
  };
}

function countryName(code: string | null | undefined) {
  if (!code) return null;
  if (code.length !== 2) return code;
  try {
    return (
      new Intl.DisplayNames(['en'], { type: 'region' }).of(
        code.toUpperCase(),
      ) ?? null
    );
  } catch {
    return null;
  }
}

export const addressLine = (a: Partial<AddressIn> | null | undefined) =>
  a
    ? [a.line1, a.line2, a.city, a.state, a.country].filter(Boolean).join(', ')
    : '—';
