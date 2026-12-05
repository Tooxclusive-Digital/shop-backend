import {
  Injectable,
  Inject,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { and, asc, eq, isNull, ne, or } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { AuditLogService } from 'src/infrastructure/audit/audit-log.service';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  bankAccounts,
  companies,
  stores,
} from 'src/infrastructure/drizzle/schema';
import {
  CreateBankAccountInput,
  UpdateBankAccountInput,
} from './input/bank-account.type';

/**
 * Bank accounts for a company.
 *
 * Repointed from company_bank_accounts to the consolidated bank_accounts
 * table. Behaviour is deliberately unchanged for now — same routes, same
 * response shape, company-scoped accounts only — so the invoice flow that
 * depends on it keeps working while the other consumers are moved over one
 * at a time.
 */
@Injectable()
export class CompanyBankAccountsService {
  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly audit: AuditLogService,
  ) {}

  /**
   * Accounts available to a store: its own, plus every company-wide one.
   *
   * A null storeId on an account means "usable anywhere", which is how bank
   * accounts behaved before stores could own them. A store-specific account
   * must NOT leak into another store's list — a merchant running an NGN store
   * and a GBP store would otherwise be offered the wrong-currency account
   * when issuing an invoice, and a customer would be emailed the wrong place
   * to send money.
   *
   * Omitting storeId returns everything for the company, which is what the
   * settings screen wants when managing accounts rather than picking one.
   */
  async list(companyId: string, storeId?: string | null) {
    const scope = storeId
      ? and(
          eq(bankAccounts.companyId, companyId),
          or(eq(bankAccounts.storeId, storeId), isNull(bankAccounts.storeId)),
        )
      : eq(bankAccounts.companyId, companyId);

    return this.db
      .select()
      .from(bankAccounts)
      .where(scope)
      .orderBy(asc(bankAccounts.sortOrder), asc(bankAccounts.createdAt))
      .execute();
  }

  async findById(companyId: string, id: string) {
    const [row] = await this.db
      .select()
      .from(bankAccounts)
      .where(
        and(eq(bankAccounts.companyId, companyId), eq(bankAccounts.id, id)),
      )
      .limit(1)
      .execute();

    if (!row) throw new NotFoundException('Bank account not found');
    return row;
  }

  /**
   * The currency this account settles in, stamped on at creation.
   *
   * Read from the owning store where there is one — stores carry their own
   * defaultCurrency, so a merchant running an NGN store and a GBP store gets
   * the right currency on each account rather than one company-wide guess.
   *
   * Recorded rather than derived later because it decides whether the account
   * can be verified at all: Paystack's bank lookup is keyed on currency and
   * returns nothing outside NGN, so a UK account is stored unverified by
   * design rather than by failure.
   */
  private async resolveCurrency(companyId: string, storeId?: string | null) {
    if (storeId) {
      const [store] = await this.db
        .select({ currency: stores.defaultCurrency })
        .from(stores)
        .where(and(eq(stores.companyId, companyId), eq(stores.id, storeId)))
        .limit(1)
        .execute();

      if (store?.currency) return store.currency;
    }

    const [company] = await this.db
      .select({ currency: companies.defaultCurrency })
      .from(companies)
      .where(eq(companies.id, companyId))
      .limit(1)
      .execute();

    return company?.currency ?? null;
  }

  /**
   * Exactly one checkout account per scope.
   *
   * Checkout, payment links and booking deposits each pick "the" account to
   * show a customer, so two candidates in the same scope means the customer
   * is shown whichever sorts first — a silent coin toss over where their
   * money goes. Scope is the store, not the company: a merchant running an
   * NGN store and a GBP store needs one for each.
   */
  private async clearOtherCheckoutAccounts(
    companyId: string,
    storeId: string | null,
    keepId?: string,
  ) {
    const scope = storeId
      ? eq(bankAccounts.storeId, storeId)
      : isNull(bankAccounts.storeId);

    await this.db
      .update(bankAccounts)
      .set({ usableForCheckout: false, updatedAt: new Date() })
      .where(
        and(
          eq(bankAccounts.companyId, companyId),
          scope,
          eq(bankAccounts.usableForCheckout, true),
          ...(keepId ? [ne(bankAccounts.id, keepId)] : []),
        ),
      )
      .execute();
  }

  /**
   * One card account per scope, for the same reason as checkout: a card
   * payment is recorded into "the" card account, so two would be a coin
   * toss. Unlike checkout, none is fine: card payments then name no
   * account until staff pick one.
   */
  private async clearOtherCardAccounts(
    companyId: string,
    storeId: string | null,
    keepId: string,
  ) {
    const scope = storeId
      ? eq(bankAccounts.storeId, storeId)
      : isNull(bankAccounts.storeId);

    await this.db
      .update(bankAccounts)
      .set({ defaultForCard: false, updatedAt: new Date() })
      .where(
        and(
          eq(bankAccounts.companyId, companyId),
          scope,
          eq(bankAccounts.defaultForCard, true),
          ne(bankAccounts.id, keepId),
        ),
      )
      .execute();
  }

  async create(
    companyId: string,
    input: CreateBankAccountInput,
    actor?: { id: string; ip?: string },
  ) {
    const [row] = await this.db
      .insert(bankAccounts)
      .values({
        companyId,
        storeId: input.storeId ?? null,
        currency: await this.resolveCurrency(companyId, input.storeId),
        bankCode: input.bankCode ?? null,
        sortCode: input.sortCode?.trim() || null,
        // Only a Paystack-resolved account is verified. Everything else —
        // every non-NGN account, and anything typed by hand — stays null,
        // which is a normal state rather than a failure.
        verifiedAt: input.verified && input.bankCode ? new Date() : null,
        ...(input.usableForInvoice !== undefined && {
          usableForInvoice: input.usableForInvoice,
        }),
        ...(input.usableForCheckout !== undefined && {
          usableForCheckout: input.usableForCheckout,
        }),
        ...(input.defaultForCard !== undefined && {
          defaultForCard: input.defaultForCard,
        }),
        ...(input.instructions !== undefined && {
          instructions: input.instructions?.trim() || null,
        }),
        ...(input.requireProof !== undefined && {
          requireProof: input.requireProof,
        }),
        label: input.label.trim(),
        bankName: input.bankName.trim(),
        accountName: input.accountName.trim(),
        accountNumber: input.accountNumber.trim(),
        tin: input.tin?.trim() ?? null,
        sortOrder: input.sortOrder ?? 0,
      })
      .returning()
      .execute();

    if (row.usableForCheckout) {
      await this.clearOtherCheckoutAccounts(
        companyId,
        row.storeId ?? null,
        row.id,
      );
    } else {
      // Nothing shows at checkout without one, and every consumer throws
      // rather than degrading — so the first account in a scope takes the
      // role by default rather than leaving bank transfer silently broken.
      await this.ensureCheckoutAccount(companyId, row.storeId ?? null);
    }

    if (row.defaultForCard) {
      await this.clearOtherCardAccounts(companyId, row.storeId ?? null, row.id);
    }

    // Where a merchant's money goes. Recorded with the account details
    // rather than as a bare "created" so an owner reviewing the log can see
    // which account appeared without opening the record.
    if (actor) {
      await this.audit.logAction({
        action: 'create',
        entity: 'bank_account',
        entityId: row.id,
        userId: actor.id,
        companyId,
        ipAddress: actor.ip,
        details: `Added bank account "${row.label}"`,
        changes: {
          label: row.label,
          bankName: row.bankName,
          accountName: row.accountName,
          // Last four only: the log is read by anyone with audit access, and
          // a full account number there is more exposure than the record
          // needs.
          accountNumber: `••••${row.accountNumber.slice(-4)}`,
          usableForInvoice: row.usableForInvoice,
          usableForCheckout: row.usableForCheckout,
          defaultForCard: row.defaultForCard,
        },
      });
    }

    return row;
  }

  /**
   * Guarantees a scope has a checkout account if it has any account at all.
   *
   * Called after create and after any change that could have removed the
   * last one. Without this a merchant can end up with accounts on file and
   * a checkout that refuses every bank transfer.
   */
  private async ensureCheckoutAccount(
    companyId: string,
    storeId: string | null,
  ) {
    const scope = storeId
      ? eq(bankAccounts.storeId, storeId)
      : isNull(bankAccounts.storeId);

    const [existing] = await this.db
      .select({ id: bankAccounts.id })
      .from(bankAccounts)
      .where(
        and(
          eq(bankAccounts.companyId, companyId),
          scope,
          eq(bankAccounts.usableForCheckout, true),
        ),
      )
      .limit(1)
      .execute();

    if (existing) return;

    const [candidate] = await this.db
      .select({ id: bankAccounts.id })
      .from(bankAccounts)
      .where(and(eq(bankAccounts.companyId, companyId), scope))
      .orderBy(asc(bankAccounts.sortOrder), asc(bankAccounts.createdAt))
      .limit(1)
      .execute();

    if (!candidate) return;

    await this.db
      .update(bankAccounts)
      .set({ usableForCheckout: true, updatedAt: new Date() })
      .where(eq(bankAccounts.id, candidate.id))
      .execute();
  }

  async update(
    companyId: string,
    id: string,
    input: UpdateBankAccountInput,
    actor?: { id: string; ip?: string },
  ) {
    const current = await this.findById(companyId, id);

    /**
     * Verification vouches for one specific account number + bank pairing,
     * so it survives an unrelated edit (a label, a usage flag) and is
     * cleared when either half changes.
     *
     * Decided by comparing against the stored row rather than trusting a
     * flag from the client: the server already knows what changed, and an
     * earlier version keyed this off fields the form always sends — so
     * every save recomputed it, and re-saving a verified account wiped its
     * timestamp along with its ability to receive payouts.
     */
    const accountChanged =
      (input.accountNumber !== undefined &&
        input.accountNumber.trim() !== current.accountNumber) ||
      (input.bankCode !== undefined && input.bankCode !== current.bankCode);

    const verifiedAt = accountChanged
      ? input.verified && input.bankCode
        ? new Date()
        : null
      : undefined;

    const [row] = await this.db
      .update(bankAccounts)
      .set({
        ...(input.label !== undefined && { label: input.label.trim() }),
        ...(input.bankName !== undefined && {
          bankName: input.bankName.trim(),
        }),
        ...(input.accountName !== undefined && {
          accountName: input.accountName.trim(),
        }),
        ...(input.accountNumber !== undefined && {
          accountNumber: input.accountNumber.trim(),
        }),
        ...(input.sortCode !== undefined && {
          sortCode: input.sortCode?.trim() || null,
        }),
        ...(input.tin !== undefined && { tin: input.tin?.trim() ?? null }),
        ...(input.sortOrder !== undefined && { sortOrder: input.sortOrder }),
        ...(input.usableForInvoice !== undefined && {
          usableForInvoice: input.usableForInvoice,
        }),
        ...(input.usableForCheckout !== undefined && {
          usableForCheckout: input.usableForCheckout,
        }),
        ...(input.defaultForCard !== undefined && {
          defaultForCard: input.defaultForCard,
        }),
        ...(input.instructions !== undefined && {
          instructions: input.instructions?.trim() || null,
        }),
        ...(input.requireProof !== undefined && {
          requireProof: input.requireProof,
        }),
        // Verification tracks the account number and bank, so changing
        // either has to re-verify or clear — a stale "verified" badge against
        // new details would be worse than none.
        ...(input.bankCode !== undefined && { bankCode: input.bankCode }),
        ...(verifiedAt !== undefined && { verifiedAt }),
        updatedAt: new Date(),
      })
      .where(
        and(eq(bankAccounts.companyId, companyId), eq(bankAccounts.id, id)),
      )
      .returning()
      .execute();

    // A diff, not a dump: "what changed" is the question the log answers,
    // and listing every field makes an owner hunt for the one that moved.
    if (actor) {
      const changed: Record<string, { from: unknown; to: unknown }> = {};
      const track = <K extends keyof typeof row>(key: K, label = key) => {
        if (current[key] !== row[key]) {
          changed[label as string] = { from: current[key], to: row[key] };
        }
      };

      track('label');
      track('bankName');
      track('accountName');
      track('usableForInvoice');
      track('usableForCheckout');
      track('defaultForCard');
      track('sortCode');
      if (current.accountNumber !== row.accountNumber) {
        changed.accountNumber = {
          from: `••••${current.accountNumber.slice(-4)}`,
          to: `••••${row.accountNumber.slice(-4)}`,
        };
      }
      // Losing verification means the account can no longer take payouts,
      // which is worth seeing even though nobody set it directly.
      if (!!current.verifiedAt !== !!row.verifiedAt) {
        changed.verified = { from: !!current.verifiedAt, to: !!row.verifiedAt };
      }

      if (Object.keys(changed).length > 0) {
        await this.audit.logAction({
          action: 'update',
          entity: 'bank_account',
          entityId: row.id,
          userId: actor.id,
          companyId,
          ipAddress: actor.ip,
          details: `Updated bank account "${row.label}"`,
          changes: changed,
        });
      }
    }

    if (input.usableForCheckout === true) {
      await this.clearOtherCheckoutAccounts(
        companyId,
        row.storeId ?? null,
        row.id,
      );
    } else if (input.usableForCheckout === false) {
      // Turning the only one off would leave checkout with nothing to show,
      // so another account in the scope takes over.
      await this.ensureCheckoutAccount(companyId, row.storeId ?? null);
    }

    if (row.defaultForCard) {
      // Also on a store move: the account takes the role in its new scope.
      await this.clearOtherCardAccounts(companyId, row.storeId ?? null, row.id);
    }

    return row;
  }

  async remove(
    companyId: string,
    id: string,
    actor?: { id: string; ip?: string },
  ) {
    const account = await this.findById(companyId, id);

    if (account.isPayoutAccount) {
      // Deleting it would leave a Paystack subaccount pointing at bank
      // details we no longer hold, and card payments would fail with no
      // explanation. Stopping payouts first is a deliberate decision.
      throw new BadRequestException(
        'This account receives your card payouts. Stop payouts on it before removing it.',
      );
    }

    // Its subaccount is how payouts already made to it, and payments still settling to it, are recognised as this company's.
    if (account.paystackSubaccountCode) {
      throw new BadRequestException(
        "This account has been used for card payouts, so it's kept for your payout history.",
      );
    }

    await this.db
      .delete(bankAccounts)
      .where(
        and(eq(bankAccounts.companyId, companyId), eq(bankAccounts.id, id)),
      )
      .execute();

    // The deleted account may have been the scope's checkout account.
    await this.ensureCheckoutAccount(companyId, account.storeId ?? null);

    if (actor) {
      await this.audit.logAction({
        action: 'delete',
        entity: 'bank_account',
        entityId: account.id,
        userId: actor.id,
        companyId,
        ipAddress: actor.ip,
        details: `Removed bank account "${account.label}"`,
        // The row is gone, so the log is the only remaining record of what
        // it was.
        changes: {
          label: account.label,
          bankName: account.bankName,
          accountName: account.accountName,
          accountNumber: `••••${account.accountNumber.slice(-4)}`,
        },
      });
    }

    return { success: true };
  }
}
