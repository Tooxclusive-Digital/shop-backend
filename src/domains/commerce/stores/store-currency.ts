import { BadRequestException } from '@nestjs/common';

/**
 * A store's currency is fixed once the store exists. Product prices,
 * orders, payments and reports hold plain amounts in it, with no currency
 * of their own, so changing it would relabel all of them: a ₦10,000
 * product would become £10,000.
 *
 * Sending the current value is fine — the admin has always sent every
 * field on save — so only an actual change is refused.
 */
export function assertStoreCurrencyUnchanged(
  current: string,
  requested: string | null | undefined,
): void {
  if (requested == null) return;
  if (requested.trim().toUpperCase() === current.trim().toUpperCase()) return;

  throw new BadRequestException(
    "A store's currency can't be changed once it's set, because its prices are saved in it.",
  );
}
