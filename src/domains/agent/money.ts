import { formatAmount } from 'src/domains/notification/email/templates/format';

/** An amount in major units, e.g. "₦45,000", with no ".00" on whole amounts. */
export function money(amount: number | string | null, currency: string) {
  return formatAmount(amount, currency).replace(/\.00$/, '');
}
