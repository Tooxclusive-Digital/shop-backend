import { and, asc, eq } from 'drizzle-orm';
import { bankAccounts } from 'src/infrastructure/drizzle/schema';

type BankAccount = typeof bankAccounts.$inferSelect;

/**
 * The bank account an invoice tells the customer to pay into, read from
 * bank_accounts when the invoice is issued.
 *
 * - An account picked in the Issue Invoice sheet wins, if it is one of the
 *   invoice's store's accounts.
 * - Otherwise the store's own invoice account. Another store's account
 *   never applies: this used to take the company's first account whatever
 *   the store, so a second store's invoices carried the first store's
 *   account and TIN. Checkout, quotes and POS receipts use the same rule.
 * - An invoice with no store takes the company's first invoice account.
 */
export async function resolveInvoiceBankAccount(
  tx: any,
  args: {
    companyId: string;
    storeId: string | null;
    bankAccountId?: string | null;
  },
): Promise<BankAccount | null> {
  const { companyId, storeId, bankAccountId } = args;

  if (bankAccountId) {
    const [picked] = await tx
      .select()
      .from(bankAccounts)
      .where(
        and(
          eq(bankAccounts.companyId, companyId),
          eq(bankAccounts.id, bankAccountId),
          storeId ? eq(bankAccounts.storeId, storeId) : undefined,
        ),
      )
      .limit(1)
      .execute();
    if (picked) return picked;
  }

  const [account] = await tx
    .select()
    .from(bankAccounts)
    .where(
      and(
        eq(bankAccounts.companyId, companyId),
        eq(bankAccounts.usableForInvoice, true),
        storeId ? eq(bankAccounts.storeId, storeId) : undefined,
      ),
    )
    .orderBy(asc(bankAccounts.sortOrder), asc(bankAccounts.createdAt))
    .limit(1)
    .execute();

  return account ?? null;
}
