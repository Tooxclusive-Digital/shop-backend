import { BadRequestException } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import {
  invoices,
  orders,
  payments,
  receiptCounters,
  stores,
} from 'src/infrastructure/drizzle/schema';

/**
 * First three letters of the store name, e.g. "Lagos Island" -> "LAG".
 * Accents are dropped and digits/punctuation skipped so the code is plain
 * A-Z; a name with no letters at all falls back to "STR".
 */
export function receiptStoreCode(storeName: string): string {
  const letters = storeName
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z]/g, '')
    .toUpperCase();
  return letters.slice(0, 3) || 'STR';
}

export function formatReceiptNumber(storeCode: string, seq: number) {
  return `RCT-${storeCode}-${String(seq).padStart(6, '0')}`;
}

/**
 * The store a payment's receipt belongs to. Invoices are only ever created
 * from an order and copy its store, and orders always have one, so a
 * receipt can always be placed — the payment row is a last resort.
 */
export async function resolveReceiptStoreIdTx(
  tx: any,
  companyId: string,
  refs: {
    paymentId: string;
    invoiceId?: string | null;
    orderId?: string | null;
  },
): Promise<string> {
  let orderId = refs.orderId ?? null;

  if (refs.invoiceId) {
    const [inv] = await tx
      .select({ storeId: invoices.storeId, orderId: invoices.orderId })
      .from(invoices)
      .where(
        and(eq(invoices.companyId, companyId), eq(invoices.id, refs.invoiceId)),
      )
      .execute();
    if (inv?.storeId) return inv.storeId;
    orderId = orderId ?? inv?.orderId ?? null;
  }

  if (orderId) {
    const [ord] = await tx
      .select({ storeId: orders.storeId })
      .from(orders)
      .where(and(eq(orders.companyId, companyId), eq(orders.id, orderId)))
      .execute();
    if (ord?.storeId) return ord.storeId;
  }

  const [pay] = await tx
    .select({ storeId: payments.storeId })
    .from(payments)
    .where(
      and(eq(payments.companyId, companyId), eq(payments.id, refs.paymentId)),
    )
    .execute();
  if (pay?.storeId) return pay.storeId;

  throw new BadRequestException(
    'Cannot issue a receipt: this payment is not linked to a store',
  );
}

/**
 * Claims the next receipt number for a store. The store code is baked into
 * the stored number at issue time, so renaming a store later leaves its
 * past receipts untouched. The counter is a single upsert rather than
 * select-then-insert: two sales racing on a store's first receipt would
 * otherwise both see no counter, both insert, and one would fail on the
 * unique index — rolling back that sale's payment.
 */
export async function nextReceiptNumberTx(
  tx: any,
  companyId: string,
  storeId: string,
): Promise<{ sequenceNumber: number; receiptNumber: string }> {
  const [store] = await tx
    .select({ name: stores.name })
    .from(stores)
    .where(and(eq(stores.companyId, companyId), eq(stores.id, storeId)))
    .execute();

  const [row] = await tx
    .insert(receiptCounters)
    .values({ companyId, storeId, nextNumber: 2, updatedAt: new Date() })
    .onConflictDoUpdate({
      target: [receiptCounters.companyId, receiptCounters.storeId],
      set: {
        nextNumber: sql`${receiptCounters.nextNumber} + 1`,
        updatedAt: new Date(),
      },
    })
    .returning({ nextNumber: receiptCounters.nextNumber })
    .execute();

  const sequenceNumber = row.nextNumber - 1;
  return {
    sequenceNumber,
    receiptNumber: formatReceiptNumber(
      receiptStoreCode(store?.name ?? ''),
      sequenceNumber,
    ),
  };
}
