import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, desc, eq, gt, ilike, inArray, or, sql } from 'drizzle-orm';
import { resolveReceivedInto } from 'src/domains/billing/payment/payment-received-into';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  customers,
  orders,
  payments,
  storeCreditEntries,
  stores,
  users,
} from 'src/infrastructure/drizzle/schema';
import type { StoreCreditKind } from 'src/infrastructure/drizzle/schema/customers/store-credit-entries.schema';
import { AuditLogService } from 'src/infrastructure/audit/audit-log.service';
import { CacheService } from 'src/infrastructure/cache/cache.service';
import { User } from 'src/domains/iam/types/user.type';
import { StoreCreditIssuedNotificationService } from 'src/domains/notification/email/services/store-credit-issued.service';

type Tx = db;

/** Ways money can come in when credit is added by hand. */
export const MONEY_RECEIVED_METHODS = [
  'cash',
  'bank_transfer',
  'pos',
  'card_manual',
  'other',
] as const;
export type MoneyReceivedMethod = (typeof MONEY_RECEIVED_METHODS)[number];

/** Credit kinds that move money paid on an order onto the customer's
 * balance, so it no longer counts toward the order. */
export const MOVED_OFF_ORDER = [
  'overpaid',
  'dropped_item',
  'order_reduced',
] as const satisfies readonly StoreCreditKind[];

export type WriteEntryInput = {
  companyId: string;
  customerId: string;
  /** Positive to issue, negative to spend or take away. */
  amountMinor: number;
  kind: StoreCreditKind;
  /** The money's currency, when it comes from an order or payment. Credit
   * is held in the store's default currency, so anything else is refused. */
  currency?: string | null;
  orderId?: string | null;
  returnId?: string | null;
  paymentId?: string | null;
  note?: string | null;
  createdByUserId?: string | null;
};

export type AdjustCreditInput = {
  direction: 'add' | 'remove';
  /** Major units, as typed. */
  amount: number;
  reason: string;
  /** Only when adding: the customer paid this money and it wasn't
   * recorded, so a payment is recorded alongside the credit. */
  moneyReceived?: {
    method: MoneyReceivedMethod;
    reference?: string | null;
    /** When the money came in, if not now. */
    receivedAt?: string | null;
    /** The bank account it went into, if not the default for the method. */
    bankAccountId?: string | null;
  } | null;
};

const formatMinor = (minor: number, currency: string) =>
  `${currency === 'NGN' ? '₦' : `${currency} `}${(minor / 100).toLocaleString(
    'en-NG',
    { maximumFractionDigits: 2 },
  )}`;

/**
 * A customer's store credit (docs/store-credit/plan.md): money the store
 * holds for them, issued when they're owed money the store keeps (a return,
 * a dropped item, paying too much) and spent as a payment method.
 *
 * Every change is a store_credit_entries row; customers.store_credit_minor
 * caches the sum. Each write locks the customer's row first, so two tills
 * spending the same credit at once can't both succeed.
 */
@Injectable()
export class StoreCreditService {
  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly audit: AuditLogService,
    private readonly cache: CacheService,
    private readonly issuedEmail: StoreCreditIssuedNotificationService,
  ) {}

  /**
   * Emails the customer that credit was added (call once the entry is
   * committed). Never throws: a failed email mustn't undo the credit.
   * Credit added by hand says only who added it, since the reason typed
   * may be an internal note.
   */
  async notifyIssued(companyId: string, entryId: string) {
    try {
      const [row] = await this.db
        .select({
          entry: storeCreditEntries,
          name: customers.displayName,
          email: customers.billingEmail,
          bounced: customers.emailBounced,
          balanceMinor: customers.storeCreditMinor,
          storeName: stores.name,
          orderNumber: orders.orderNumber,
        })
        .from(storeCreditEntries)
        .innerJoin(customers, eq(customers.id, storeCreditEntries.customerId))
        .leftJoin(stores, eq(stores.id, storeCreditEntries.storeId))
        .leftJoin(orders, eq(orders.id, storeCreditEntries.orderId))
        .where(
          and(
            eq(storeCreditEntries.companyId, companyId),
            eq(storeCreditEntries.id, entryId),
          ),
        )
        .execute();
      if (!row?.email || row.bounced) return;
      const e = row.entry;
      if (Number(e.amountMinor) <= 0) return;

      const order = row.orderNumber ? `order ${row.orderNumber}` : 'your order';
      const reason =
        e.kind === 'return'
          ? `Return on ${order}`
          : e.kind === 'dropped_item'
            ? `Item removed from ${order}`
            : e.kind === 'order_reduced'
              ? `${order.charAt(0).toUpperCase()}${order.slice(1)} reduced below what you paid`
              : e.kind === 'overpaid'
                ? `Paid more than was owed on ${order}`
                : `Added by ${row.storeName ?? 'the store'}`;

      await this.issuedEmail.send({
        companyId,
        storeId: e.storeId,
        storeName: row.storeName ?? undefined,
        toEmail: row.email,
        customerName: row.name,
        currency: e.currency,
        amountMinor: Number(e.amountMinor),
        balanceMinor: Number(row.balanceMinor ?? 0),
        reason,
      });
    } catch (err) {
      console.error('Store credit email failed:', err);
    }
  }

  /** The customer, locked for the rest of the transaction, with the
   * currency their credit is held in. */
  private async lockCustomerInTx(
    tx: Tx,
    companyId: string,
    customerId: string,
  ) {
    const [row] = await tx
      .select({
        id: customers.id,
        storeId: customers.storeId,
        displayName: customers.displayName,
        balanceMinor: customers.storeCreditMinor,
      })
      .from(customers)
      .where(
        and(eq(customers.companyId, companyId), eq(customers.id, customerId)),
      )
      .for('update')
      .execute();
    if (!row) throw new NotFoundException('Customer not found');

    return {
      ...row,
      balanceMinor: Number(row.balanceMinor ?? 0),
      currency: await this.currencyOfStore(tx, row.storeId),
    };
  }

  private async currencyOfStore(tx: Tx, storeId: string | null) {
    if (!storeId) return 'NGN';
    const [store] = await tx
      .select({ currency: stores.defaultCurrency })
      .from(stores)
      .where(eq(stores.id, storeId))
      .execute();
    return (store?.currency ?? 'NGN').toUpperCase();
  }

  /**
   * Writes one entry and moves the cached balance with it. Refuses to take
   * the balance below zero, and refuses money in a currency other than the
   * one the credit is held in.
   */
  async writeEntryInTx(tx: Tx, input: WriteEntryInput) {
    const amountMinor = Math.round(Number(input.amountMinor));
    if (!Number.isFinite(amountMinor) || amountMinor === 0) {
      throw new BadRequestException('A store credit amount must not be zero');
    }

    const customer = await this.lockCustomerInTx(
      tx,
      input.companyId,
      input.customerId,
    );

    if (input.currency && input.currency.toUpperCase() !== customer.currency) {
      throw new BadRequestException(
        `Store credit is held in ${customer.currency}, so it can't be used for a ${input.currency.toUpperCase()} amount.`,
      );
    }

    const newBalance = customer.balanceMinor + amountMinor;
    if (newBalance < 0) {
      throw new BadRequestException(
        customer.balanceMinor > 0
          ? `${customer.displayName} has only ${formatMinor(customer.balanceMinor, customer.currency)} store credit.`
          : `${customer.displayName} has no store credit.`,
      );
    }

    const [entry] = await tx
      .insert(storeCreditEntries)
      .values({
        companyId: input.companyId,
        storeId: customer.storeId,
        customerId: input.customerId,
        amountMinor,
        currency: customer.currency,
        kind: input.kind,
        orderId: input.orderId ?? null,
        returnId: input.returnId ?? null,
        paymentId: input.paymentId ?? null,
        note: input.note ?? null,
        createdByUserId: input.createdByUserId ?? null,
      })
      .returning()
      .execute();

    await tx
      .update(customers)
      .set({
        storeCreditMinor: sql`${customers.storeCreditMinor} + ${amountMinor}`,
        updatedAt: new Date(),
      })
      .where(eq(customers.id, input.customerId))
      .execute();

    return { entry, balanceMinor: newBalance, currency: customer.currency };
  }

  /** Puts credit on the customer's balance. */
  issueInTx(
    tx: Tx,
    input: Omit<WriteEntryInput, 'amountMinor' | 'kind'> & {
      amountMinor: number;
      kind: Exclude<StoreCreditKind, 'spent' | 'expired'>;
    },
  ) {
    if (input.amountMinor <= 0) {
      throw new BadRequestException('Store credit issued must be more than 0');
    }
    return this.writeEntryInTx(tx, input);
  }

  /** Takes credit off the balance to pay for something. */
  spendInTx(
    tx: Tx,
    input: Omit<WriteEntryInput, 'amountMinor' | 'kind'> & {
      amountMinor: number;
    },
  ) {
    if (input.amountMinor <= 0) {
      throw new BadRequestException('Store credit spent must be more than 0');
    }
    return this.writeEntryInTx(tx, {
      ...input,
      amountMinor: -input.amountMinor,
      kind: 'spent',
    });
  }

  /**
   * What's been paid on an order but moved to the customer's store credit
   * since (an item dropped, the order cut below what was paid, a payment
   * for too much). Those payments still exist, so anything summing an
   * order's payments takes this off to know what still counts toward it.
   */
  async movedOffOrderInTx(tx: Tx, companyId: string, orderId: string) {
    const [{ moved }] = await tx
      .select({
        moved: sql<string>`coalesce(sum(${storeCreditEntries.amountMinor}), 0)::text`,
      })
      .from(storeCreditEntries)
      .where(
        and(
          eq(storeCreditEntries.companyId, companyId),
          eq(storeCreditEntries.orderId, orderId),
          inArray(storeCreditEntries.kind, [...MOVED_OFF_ORDER]),
        ),
      )
      .execute();
    return Number(moved ?? 0);
  }

  async balance(companyId: string, customerId: string) {
    const [row] = await this.db
      .select({
        balanceMinor: customers.storeCreditMinor,
        storeId: customers.storeId,
      })
      .from(customers)
      .where(
        and(eq(customers.companyId, companyId), eq(customers.id, customerId)),
      )
      .execute();
    if (!row) throw new NotFoundException('Customer not found');
    return {
      balanceMinor: Number(row.balanceMinor ?? 0),
      currency: await this.currencyOfStore(this.db, row.storeId),
    };
  }

  /** The balance and every change behind it, newest first. */
  async history(companyId: string, customerId: string, limit = 100) {
    const { balanceMinor, currency } = await this.balance(
      companyId,
      customerId,
    );

    const rows = await this.db
      .select({
        entry: storeCreditEntries,
        orderNumber: orders.orderNumber,
        paymentMethod: payments.method,
        actorFirstName: users.firstName,
        actorLastName: users.lastName,
      })
      .from(storeCreditEntries)
      .leftJoin(
        orders,
        and(
          eq(orders.id, storeCreditEntries.orderId),
          eq(orders.companyId, storeCreditEntries.companyId),
        ),
      )
      .leftJoin(payments, eq(payments.id, storeCreditEntries.paymentId))
      .leftJoin(users, eq(users.id, storeCreditEntries.createdByUserId))
      .where(
        and(
          eq(storeCreditEntries.companyId, companyId),
          eq(storeCreditEntries.customerId, customerId),
        ),
      )
      .orderBy(desc(storeCreditEntries.createdAt))
      .limit(Math.min(Math.max(limit, 1), 500))
      .execute();

    return {
      balanceMinor,
      currency,
      entries: rows.map((r) => ({
        ...r.entry,
        orderNumber: r.orderNumber ?? null,
        paymentMethod: r.paymentMethod ?? null,
        createdByName:
          [r.actorFirstName, r.actorLastName].filter(Boolean).join(' ') || null,
      })),
    };
  }

  /**
   * For Zuri: customers' store credit by name, email or phone, each with
   * their latest changes. With no search, who holds credit (largest
   * first) and the total the store owes in credit. Major units.
   */
  async lookup(
    companyId: string,
    storeId: string | null | undefined,
    search?: string | null,
    limit = 5,
  ) {
    const term = search?.trim();
    const where = and(
      eq(customers.companyId, companyId),
      storeId ? eq(customers.storeId, storeId) : undefined,
      term
        ? or(
            ilike(customers.displayName, `%${term}%`),
            ilike(customers.billingEmail, `%${term}%`),
            ilike(customers.phone, `%${term}%`),
          )
        : gt(customers.storeCreditMinor, 0),
    );

    const rows = await this.db
      .select({
        id: customers.id,
        name: customers.displayName,
        storeId: customers.storeId,
        balanceMinor: customers.storeCreditMinor,
      })
      .from(customers)
      .where(where)
      .orderBy(desc(customers.storeCreditMinor))
      .limit(Math.min(Math.max(limit, 1), 20))
      .execute();

    const out: Array<{
      customer: string;
      balance: number;
      currency: string;
      recent: Array<{
        date: Date;
        kind: string;
        amount: number;
        orderNumber: string | null;
        by: string | null;
      }>;
    }> = [];
    for (const r of rows) {
      const h = await this.history(companyId, r.id, 5);
      out.push({
        customer: r.name,
        balance: Number(r.balanceMinor ?? 0) / 100,
        currency: h.currency,
        recent: h.entries.map((e) => ({
          date: e.createdAt,
          kind: e.kind,
          amount: Number(e.amountMinor) / 100,
          orderNumber: e.orderNumber,
          by: e.createdByName,
        })),
      });
    }

    if (term) return { customers: out };

    const [{ total }] = await this.db
      .select({
        total: sql<string>`coalesce(sum(${customers.storeCreditMinor}), 0)::text`,
      })
      .from(customers)
      .where(
        and(
          eq(customers.companyId, companyId),
          storeId ? eq(customers.storeId, storeId) : undefined,
        ),
      )
      .execute();
    return {
      totalOutstanding: Number(total ?? 0) / 100,
      customersWithCredit: out,
    };
  }

  /**
   * Adds or takes away credit by hand, with a reason. Adding "money
   * received" also records the payment the customer made, so the money
   * shows in cash and bank reports, not only on their balance.
   */
  async adjust(
    companyId: string,
    customerId: string,
    input: AdjustCreditInput,
    actor: User,
    ip?: string,
  ) {
    const amountMinor = Math.round(Number(input.amount) * 100);
    if (!Number.isFinite(amountMinor) || amountMinor <= 0) {
      throw new BadRequestException('Amount must be more than 0');
    }
    const reason = input.reason?.trim();
    if (!reason) throw new BadRequestException('Give a reason');
    if (input.direction === 'remove' && input.moneyReceived) {
      throw new BadRequestException(
        'Money received only applies when adding credit',
      );
    }

    const result = await this.db.transaction(async (tx) => {
      let paymentId: string | null = null;

      if (input.direction === 'add' && input.moneyReceived) {
        const customer = await this.lockCustomerInTx(tx, companyId, customerId);
        const receivedAt = input.moneyReceived.receivedAt
          ? new Date(input.moneyReceived.receivedAt)
          : new Date();
        if (Number.isNaN(receivedAt.getTime()) || receivedAt > new Date()) {
          throw new BadRequestException(
            'The date received must be today or earlier',
          );
        }

        const bankAccountId = await resolveReceivedInto(tx, {
          companyId,
          storeId: customer.storeId,
          method: input.moneyReceived.method,
          bankAccountId: input.moneyReceived.bankAccountId,
        });

        const [payment] = await tx
          .insert(payments)
          .values({
            companyId,
            storeId: customer.storeId,
            orderId: null,
            invoiceId: null,
            method: input.moneyReceived.method,
            bankAccountId,
            status: 'succeeded',
            currency: customer.currency,
            amountMinor,
            reference: input.moneyReceived.reference?.trim() || null,
            meta: { storeCredit: true, customerId, note: reason },
            receivedAt,
            confirmedAt: new Date(),
            createdByUserId: actor.id,
            confirmedByUserId: actor.id,
          } as any)
          .returning({ id: payments.id })
          .execute();
        paymentId = payment.id;
      }

      return this.writeEntryInTx(tx, {
        companyId,
        customerId,
        amountMinor: input.direction === 'add' ? amountMinor : -amountMinor,
        kind: paymentId ? 'money_received' : 'manual',
        paymentId,
        note: reason,
        createdByUserId: actor.id,
      });
    });

    await this.cache.bumpCompanyVersion(companyId);
    if (input.direction === 'add') {
      void this.notifyIssued(companyId, result.entry.id);
    }
    await this.audit.logAction({
      action: 'update',
      entity: 'customer',
      entityId: customerId,
      userId: actor.id,
      companyId,
      ipAddress: ip,
      details:
        input.direction === 'add'
          ? `Added ${formatMinor(amountMinor, result.currency)} store credit`
          : `Took away ${formatMinor(amountMinor, result.currency)} store credit`,
      changes: {
        companyId,
        customerId,
        entryId: result.entry.id,
        amountMinor: result.entry.amountMinor,
        kind: result.entry.kind,
        paymentId: result.entry.paymentId,
        reason,
        balanceMinor: result.balanceMinor,
      },
    });

    return {
      entry: result.entry,
      balanceMinor: result.balanceMinor,
      currency: result.currency,
    };
  }
}
