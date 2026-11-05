import { and, asc, eq, isNull, or, sql } from 'drizzle-orm';
import { bankAccounts } from 'src/infrastructure/drizzle/schema';

type BankAccount = typeof bankAccounts.$inferSelect;

/**
 * The bank account an invoice tells the customer to pay into, read from
 * bank_accounts when the invoice is issued.
 *
 * - An account picked in the Issue Invoice sheet wins.
 * - Otherwise the invoice's own store's account, then a company-wide one.
 *   Another store's account never applies: this used to take the
 *   company's first account whatever the store, so a second store's
 *   invoices (LSA home, under Serene) carried the first store's account
 *   and TIN. Checkout, quotes and POS receipts already use this rule.
 * - An invoice with no store takes a company-wide account first, then any.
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
        storeId
          ? or(eq(bankAccounts.storeId, storeId), isNull(bankAccounts.storeId))
          : undefined,
      ),
    )
    .orderBy(
      // With a store: its own account (non-null sorts first), then
      // company-wide. Without one: company-wide first.
      storeId
        ? asc(bankAccounts.storeId)
        : sql`${bankAccounts.storeId} IS NULL DESC`,
      asc(bankAccounts.sortOrder),
      asc(bankAccounts.createdAt),
    )
    .limit(1)
    .execute();

  return account ?? null;
}
