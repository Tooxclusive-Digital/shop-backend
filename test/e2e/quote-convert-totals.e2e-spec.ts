/**
 * An order made from a quote totals like the quote: tax, discount and
 * shipping included, against a real database.
 *
 * With the Invoicing plugin off, an order has no invoice to carry tax, so
 * its totals used to be subtotal + shipping - discount: the quote's VAT
 * vanished, and "submit for payment" (which re-totals the order) dropped
 * any tax set at conversion. The order now takes each line's tax from its
 * quote. The order service is driven through its own methods with only
 * what totalling needs; the rows are real.
 */
import { randomUUID } from 'crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from 'src/infrastructure/drizzle/schema';
import { ManualOrdersService } from 'src/domains/commerce/orders/manual-orders.service';
import { InvoiceTotalsService } from 'src/domains/billing/invoice/invoice-totals.service';
import { quoteLineTaxes } from 'src/domains/commerce/orders/quote-line-taxes';
import { closePool, getPool } from './harness';
import { cleanupTenants, E2E_MARKER } from './fixtures';

const proto = ManualOrdersService.prototype as any;

describe('orders from quotes keep their tax', () => {
  let pool: Pool;
  let db: any;
  const companyId = randomUUID();
  const storeId = randomUUID();
  const taxId = randomUUID();

  // Only what totalling an order touches.
  const orders = () => ({
    db,
    invoiceTotals: new InvoiceTotalsService(),
    toMinor: proto.toMinor,
    recalculateTotalsInTx: proto.recalculateTotalsInTx,
    quoteTaxedTotals: proto.quoteTaxedTotals,
  });

  const clearOrders = async (p: Pool) => {
    await p.query(
      `DELETE FROM orders WHERE company_id IN
         (SELECT id FROM companies WHERE name LIKE $1)`,
      [`${E2E_MARKER}-quote-tax-%`],
    );
  };

  beforeAll(async () => {
    pool = getPool();
    await clearOrders(pool);
    await cleanupTenants(pool);
    db = drizzle(pool, { schema });

    const name = `${E2E_MARKER}-quote-tax-${randomUUID().slice(0, 8)}`;
    await pool.query(
      `INSERT INTO companies (id, name, slug, is_active) VALUES ($1, $2, $2, true)`,
      [companyId, name],
    );
    await pool.query(
      `INSERT INTO stores (id, company_id, name, slug, default_currency)
       VALUES ($1, $2, 'Ivory Lane', $3, 'NGN')`,
      [storeId, companyId, `${name}-a`],
    );
    await pool.query(
      `INSERT INTO taxes (id, company_id, name, rate_bps) VALUES ($1, $2, 'VAT', 750)`,
      [taxId, companyId],
    );
  });

  afterAll(async () => {
    await clearOrders(pool);
    await pool.query(`DELETE FROM companies WHERE id = $1`, [companyId]);
    await cleanupTenants(pool);
    await closePool();
  });

  /**
   * A quote of two custom lines: a sofa at ₦100,000 × 2 with 7.5% VAT and
   * delivery at ₦20,000, untaxed; and the order it became, with the
   * quote's ₦10,000 discount and ₦5,000 shipping.
   */
  const orderFromQuote = async (withQuote = true) => {
    const quoteId = randomUUID();
    await pool.query(
      `INSERT INTO quote_requests (id, company_id, store_id, customer_email, currency)
       VALUES ($1, $2, $3, 'adaeze@example.test', 'NGN')`,
      [quoteId, companyId, storeId],
    );
    await pool.query(
      `INSERT INTO quote_request_items (id, quote_request_id, name_snapshot, quantity, unit_price_minor, tax_id, tax_name, tax_rate_bps, position)
       VALUES (gen_random_uuid(), $1, 'Sofa', 2, 100000, $2, 'VAT', 750, 0),
              (gen_random_uuid(), $1, 'Delivery', 1, 20000, NULL, NULL, 0, 1)`,
      [quoteId, taxId],
    );
    const orderId = randomUUID();
    await pool.query(
      `INSERT INTO orders (id, order_number, company_id, store_id, status, channel, currency,
         subtotal, discount_total, tax_total, shipping_total, total,
         discount_total_minor, shipping_total_minor, quote_request_id, source_type)
       VALUES ($1, $2, $3, $4, 'draft', 'manual', 'NGN', 0, 10000, 0, 5000, 0,
         1000000, 500000, $5, 'quote')`,
      [
        orderId,
        `ORD-${orderId.slice(0, 6)}`,
        companyId,
        storeId,
        withQuote ? quoteId : null,
      ],
    );
    await pool.query(
      `INSERT INTO order_custom_items (id, store_id, company_id, order_id, name, quantity, unit_price, unit_price_minor, line_total, line_total_minor, currency)
       VALUES (gen_random_uuid(), $1, $2, $3, 'Sofa', 2, 100000, 10000000, 200000, 20000000, 'NGN'),
              (gen_random_uuid(), $1, $2, $3, 'Delivery', 1, 20000, 2000000, 20000, 2000000, 'NGN')`,
      [storeId, companyId, orderId],
    );
    return orderId;
  };

  const totals = async (orderId: string) =>
    (
      await pool.query(
        `SELECT tax_total_minor::bigint AS tax, total_minor::bigint AS total,
                discount_total_minor::bigint AS discount, shipping_total_minor::bigint AS shipping
         FROM orders WHERE id = $1`,
        [orderId],
      )
    ).rows.map((r) => ({
      tax: Number(r.tax),
      total: Number(r.total),
      discount: Number(r.discount),
      shipping: Number(r.shipping),
    }))[0];

  it('totals an order from a quote with its VAT, discount and shipping', async () => {
    const orderId = await orderFromQuote();
    await proto.recalculateTotals.call(orders(), companyId, orderId);

    // Lines ₦220,000 less ₦10,000 discount = ₦210,000. VAT is 7.5% of the
    // sofas, scaled by the discount: ₦15,000 × 210/220 = ₦14,318.18.
    // Plus ₦5,000 shipping.
    expect(await totals(orderId)).toEqual({
      tax: 1_431_818,
      total: 21_000_000 + 1_431_818 + 500_000,
      discount: 1_000_000,
      shipping: 500_000,
    });

    // Totalled again ("submit for payment" does): the tax stays.
    await proto.recalculateTotals.call(orders(), companyId, orderId);
    expect((await totals(orderId)).tax).toBe(1_431_818);
  });

  it('totals an order without a quote as before, untaxed', async () => {
    const orderId = await orderFromQuote(false);
    await proto.recalculateTotals.call(orders(), companyId, orderId);
    expect(await totals(orderId)).toEqual({
      tax: 0,
      total: 22_000_000 - 1_000_000 + 500_000,
      discount: 1_000_000,
      shipping: 500_000,
    });
  });

  it("knows each line's tax from the quote: taxed lines by name, the rest none", async () => {
    const orderId = await orderFromQuote();
    const taxes = await quoteLineTaxes(db, companyId, orderId);
    expect(taxes?.forCustom('Sofa')).toEqual({
      taxId,
      taxName: 'VAT',
      rateBps: 750,
      inclusive: false,
    });
    expect(taxes?.forCustom('Delivery')).toBeNull();
    expect(taxes?.forCustom('Something added later')).toBeNull();
  });
});
