import {
  pgTable,
  uuid,
  text,
  boolean,
  integer,
  numeric,
  timestamp,
  index,
} from 'drizzle-orm/pg-core';
import { defaultId } from 'src/infrastructure/drizzle/id';
import { companies } from '../companies/companies.schema';
import { stores } from '../commerce/stores/stores.schema';

/**
 * The single record of a merchant's bank accounts.
 *
 * Replaces three separate sources that had drifted apart: company_bank_accounts
 * (invoices), invoice_branding.bankDetails (checkout, payment links, quote and
 * invoice PDFs) and payment_methods.config.bankDetails (checkout methods,
 * booking deposit emails). A merchant updating one left the others stale, with
 * nothing to tell them — worst on booking confirmations, where a customer is
 * emailed transfer instructions for a deposit.
 *
 * Grew out of store_bank_transfer_details, which had the right shape but was
 * never wired to anything.
 */
export const bankAccounts = pgTable(
  'bank_accounts',
  {
    id: uuid('id').primaryKey().$defaultFn(defaultId),

    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),

    /**
     * The store the account belongs to. Every account has one: a store only
     * ever sees, invoices with and takes payments into its own accounts, so
     * one brand's bank details never show on another's. A merchant who uses
     * the same bank account for two stores adds it to each. (Company-wide
     * accounts, a null store, were removed by 0190.)
     */
    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id, {
        onDelete: 'cascade',
      }),

    label: text('label').notNull().default('Bank Account'),

    accountName: text('account_name').notNull(),
    accountNumber: text('account_number').notNull(),
    bankName: text('bank_name').notNull(),

    /**
     * UK sort code (and the equivalent routing number elsewhere).
     *
     * Not optional in practice for a non-Nigerian merchant: a UK customer
     * cannot make a transfer from an account number alone, so a booking
     * deposit email without this is unusable. Null for Nigerian accounts,
     * where the bank name and NUBAN are sufficient — and where Paystack's
     * verification covers the pairing anyway.
     */
    sortCode: text('sort_code'),

    /**
     * Currency the account settles in, taken from the owning store (or the
     * company, for a company-wide account) — stores carry their own
     * defaultCurrency, so a merchant with an NGN store and a GBP store gets
     * the right one on each account.
     *
     * Load-bearing: Paystack's bank lookup is keyed on currency and returns
     * 283 banks for NGN and *zero* for GBP. Gating account creation on
     * verification would lock a UK merchant out of entering bank details at
     * all — for invoices, quotes and booking deposits, none of which involve
     * Paystack.
     */
    currency: text('currency'),

    /**
     * Paystack's bank code (e.g. "058"). Only meaningful for NG accounts, and
     * only present once verified — a bank name alone can't be resolved.
     */
    bankCode: text('bank_code'),

    /**
     * When Paystack confirmed the account name matches the number. Null means
     * unverified, which is normal and permitted: every non-NG account, and any
     * NG account carried over from the old tables.
     *
     * Only the payout account *requires* this, since that one settles real
     * money via a Paystack subaccount.
     */
    verifiedAt: timestamp('verified_at', { withTimezone: true }),

    // ── What this account is used for ───────────────────────────────────
    // Flags rather than a single 'purpose', because one account commonly
    // serves several — a sole trader has exactly one bank account and expects
    // it to work everywhere.
    usableForInvoice: boolean('usable_for_invoice').notNull().default(true),
    usableForCheckout: boolean('usable_for_checkout').notNull().default(false),
    /** The Paystack subaccount destination. At most one per company. */
    isPayoutAccount: boolean('is_payout_account').notNull().default(false),
    /**
     * Card payments (the till's "Card", Record Payment's card options) are
     * recorded as received into this account: the bank behind the store's
     * POS machine. At most one per scope (a store, or company-wide), like
     * the checkout account. Transfers need no flag of their own: they go to
     * the checkout account, the one customers are told to pay into.
     */
    defaultForCard: boolean('default_for_card').notNull().default(false),

    /**
     * The Paystack subaccount created from this account's bank details.
     *
     * Kept here rather than in payment_methods.config so bank details live in
     * exactly one place — the subaccount is derived from this row, not from a
     * second copy of the same numbers.
     */
    paystackSubaccountCode: text('paystack_subaccount_code'),

    /** Our cut of each sale, as a percentage, at the time the subaccount was
     * created. Recorded because changing the platform rate later must not
     * silently rewrite what an existing merchant agreed to. */
    percentageCharge: numeric('percentage_charge'),

    /**
     * When the payout details last changed.
     *
     * Paystack holds a subaccount's FIRST payout until it verifies the
     * account manually, and changing the bank details restarts that hold.
     * Charges keep succeeding throughout, so without surfacing this a
     * merchant takes sales for days and sees no money.
     */
    payoutDetailsChangedAt: timestamp('payout_details_changed_at', {
      withTimezone: true,
    }),

    /** Shown to a customer alongside the account at checkout. */
    instructions: text('instructions'),
    /** Ask the customer to upload proof of transfer. */
    requireProof: boolean('require_proof').notNull().default(true),

    /** Tax identifier printed on invoices next to the account. */
    tin: text('tin'),

    sortOrder: integer('sort_order').notNull().default(0),

    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index('bank_accounts_company_idx').on(t.companyId),
    index('bank_accounts_store_idx').on(t.storeId),
    // Deliberately NOT unique on storeId — the table it grew from allowed one
    // account per store, which is what blocked the multi-account model
    // invoices already rely on.
    index('bank_accounts_company_payout_idx').on(
      t.companyId,
      t.isPayoutAccount,
    ),
  ],
);
