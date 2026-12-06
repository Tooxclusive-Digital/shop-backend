import { sql, type AnyColumn, type SQL } from 'drizzle-orm';

/**
 * Matches a saved email address against one from a campaign send.
 *
 * Send lists, unsubscribe tokens and Resend webhooks all carry the address
 * lowercased, but customers and subscribers keep the case it was typed in.
 * An exact match missed "Ada@…", so unsubscribes and bounces never reached
 * that row and the next campaign went to it again.
 */
export function sameEmail(column: AnyColumn, email: string): SQL {
  return sql`lower(${column}) = ${email.toLowerCase().trim()}`;
}
