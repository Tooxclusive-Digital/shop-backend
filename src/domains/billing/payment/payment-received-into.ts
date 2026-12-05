import { BadRequestException } from '@nestjs/common';
import { and, asc, eq, isNull, or } from 'drizzle-orm';
import { bankAccounts } from 'src/infrastructure/drizzle/schema';

/**
 * Which of the merchant's bank accounts a payment went into.
 *
 * Card payments land in the account behind the store's POS machine (the
 * account marked "card payments go here"); transfers in the checkout
 * account, the one the till and checkout tell customers to pay into. Staff
 * can pick another account when recording a payment (a customer who
 * transferred to a second bank), and that pick wins.
 *
 * Gateway payments settle through Paystack, and cash and store credit never
 * touch a bank, so those stay null.
 */
const CARD_METHODS = new Set(['pos', 'card_manual']);
const TRANSFER_METHODS = new Set(['bank_transfer']);
/** Methods staff may pin to an account, though only card and transfer
 * have a default. */
const BANKED_METHODS = new Set([...CARD_METHODS, ...TRANSFER_METHODS, 'other']);

export function paymentGoesToBank(method: string): boolean {
  return BANKED_METHODS.has(method);
}

export async function resolveReceivedInto(
  tx: any,
  args: {
    companyId: string;
    storeId: string | null;
    method: string;
    /** Picked by staff; must belong to this store or the whole company. */
    bankAccountId?: string | null;
  },
): Promise<string | null> {
  const { companyId, storeId, method, bankAccountId } = args;
  if (!paymentGoesToBank(method)) return null;

  // The store's own accounts and the company-wide ones; never another
  // store's (the same rule invoices and checkout follow).
  const inScope = storeId
    ? or(eq(bankAccounts.storeId, storeId), isNull(bankAccounts.storeId))
    : isNull(bankAccounts.storeId);

  if (bankAccountId) {
    const [picked] = await tx
      .select({ id: bankAccounts.id })
      .from(bankAccounts)
      .where(
        and(
          eq(bankAccounts.companyId, companyId),
          eq(bankAccounts.id, bankAccountId),
          inScope,
        ),
      )
      .limit(1)
      .execute();
    if (!picked) {
      throw new BadRequestException(
        "That bank account isn't one of this store's accounts.",
      );
    }
    return picked.id;
  }

  const role = CARD_METHODS.has(method)
    ? eq(bankAccounts.defaultForCard, true)
    : TRANSFER_METHODS.has(method)
      ? eq(bankAccounts.usableForCheckout, true)
      : null;
  if (!role) return null;

  const [account] = await tx
    .select({ id: bankAccounts.id })
    .from(bankAccounts)
    .where(and(eq(bankAccounts.companyId, companyId), role, inScope))
    // The store's own account before a company-wide one (nulls sort last).
    .orderBy(
      asc(bankAccounts.storeId),
      asc(bankAccounts.sortOrder),
      asc(bankAccounts.createdAt),
    )
    .limit(1)
    .execute();

  return account?.id ?? null;
}
