/**
 * A transfer's audit trail on its detail endpoint: newest first, each entry
 * naming who did it; creation and status changes carry the note given with
 * them; and an items edit says what changed against the list before it,
 * not the whole new list. A transfer whose creation predates the log
 * reports its first edit with unknown earlier quantities, and another
 * company's transfer stays out of reach.
 */
import { randomUUID } from 'crypto';
import { NotFoundException } from '@nestjs/common';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from 'src/infrastructure/drizzle/schema';
import { InventoryTransfersService } from 'src/domains/commerce/inventory/services/inventory-transfers.service';
import { TransferStoreMatchingService } from 'src/domains/commerce/inventory/services/transfer-store-matching.service';
import { closePool, getPool } from './harness';
import {
  cleanupTenants,
  E2E_MARKER,
  seedTwoTenants,
  TwoTenants,
} from './fixtures';

describe('transfer activity', () => {
  let pool: Pool;
  let service: InventoryTransfersService;
  let t: TwoTenants;
  const storeId = randomUUID();
  const warehouse = randomUUID();
  const lekki = randomUUID();
  const product = randomUUID();
  const green = randomUUID();
  const cream = randomUUID();
  const blue = randomUUID();
  const transfer = randomUUID();
  const unlogged = randomUUID();

  const log = (
    transferId: string,
    at: string,
    action: string,
    changes: Record<string, unknown>,
  ) =>
    pool.query(
      `INSERT INTO audit_logs (id, timestamp, company_id, user_id, entity, entity_id, action, changes)
       VALUES ($1, $2, $3, $4, 'inventory_transfer', $5, $6, $7)`,
      [
        randomUUID(),
        at,
        t.a.companyId,
        t.a.userId,
        transferId,
        action,
        changes,
      ],
    );

  // Transfers restrict deleting their locations, so they go before the
  // company's cascade reaches them.
  const cleanup = async () => {
    await pool.query(
      `DELETE FROM inventory_transfers WHERE company_id IN
         (SELECT id FROM companies WHERE name LIKE $1)`,
      [`${E2E_MARKER}-%`],
    );
    await cleanupTenants(pool);
  };

  beforeAll(async () => {
    pool = getPool();
    await cleanup();
    // Reading a transfer only touches the database.
    const db = drizzle(pool, { schema });
    // Positional, as Nest would inject them; only the reads are used.
    service = Reflect.construct(InventoryTransfersService, [
      db,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      new TransferStoreMatchingService(db as any),
    ]) as InventoryTransfersService;
    t = await seedTwoTenants(pool);
    const companyId = t.a.companyId;

    await pool.query(
      `UPDATE users SET first_name = 'Amaka', last_name = 'Obi' WHERE id = $1`,
      [t.a.userId],
    );
    await pool.query(
      `INSERT INTO stores (id, company_id, name, slug, default_currency)
       VALUES ($1, $2, 'Ivory Lane', $3, 'NGN')`,
      [storeId, companyId, `ivory-lane-${storeId.slice(0, 8)}`],
    );
    await pool.query(
      `INSERT INTO inventory_locations (id, company_id, store_id, name)
       VALUES ($1, $3, $4, 'Warehouse'), ($2, $3, $4, 'Lekki showroom')`,
      [warehouse, lekki, companyId, storeId],
    );
    await pool.query(
      `INSERT INTO products (id, company_id, store_id, name, slug)
       VALUES ($1, $2, $3, 'Wallace Throw', 'wallace-throw')`,
      [product, companyId, storeId],
    );
    await pool.query(
      `INSERT INTO product_variants (id, company_id, store_id, product_id, title, sku, regular_price)
       VALUES ($1, $4, $5, $6, 'Green', 'WT-GRN', 30000),
              ($2, $4, $5, $6, 'Cream', 'WT-CRM', 30000),
              ($3, $4, $5, $6, 'Blue', 'WT-BLU', 30000)`,
      [green, cream, blue, companyId, storeId, product],
    );
    await pool.query(
      `INSERT INTO inventory_transfers (id, company_id, from_location_id, to_location_id, status)
       VALUES ($1, $3, $4, $5, 'completed'), ($2, $3, $4, $5, 'pending')`,
      [transfer, unlogged, companyId, warehouse, lekki],
    );
    await pool.query(
      `INSERT INTO inventory_transfer_items (id, transfer_id, product_variant_id, quantity)
       VALUES ($1, $4, $5, 5), ($2, $4, $6, 1), ($3, $4, $7, 4)`,
      [randomUUID(), randomUUID(), randomUUID(), transfer, green, cream, blue],
    );

    // As the service writes them: the request's own item list, which may
    // repeat a variant.
    await log(transfer, '2026-11-01T09:00:00Z', 'create', {
      notes: 'For the Ikoyi window',
      items: [
        { productVariantId: green, quantity: 2 },
        { productVariantId: green, quantity: 3 },
        { productVariantId: cream, quantity: 3 },
      ],
    });
    await log(transfer, '2026-11-01T10:00:00Z', 'update', {
      items: [
        { productVariantId: green, quantity: 5 },
        { productVariantId: cream, quantity: 1 },
        { productVariantId: blue, quantity: 4 },
      ],
    });
    await log(transfer, '2026-11-01T11:00:00Z', 'update', {
      beforeStatus: 'pending',
      afterStatus: 'in_transit',
      notes: 'Driver collected at 11',
    });
    await log(transfer, '2026-11-01T15:00:00Z', 'update', {
      beforeStatus: 'in_transit',
      afterStatus: 'completed',
    });

    await log(unlogged, '2026-11-02T09:00:00Z', 'update', {
      items: [{ productVariantId: green, quantity: 2 }],
    });
  });

  afterAll(async () => {
    await cleanup();
    await closePool();
  });

  it('lists the trail newest first, with who did each step', async () => {
    const { activity } = await service.getTransferById(t.a.companyId, transfer);

    expect(activity.map((a) => [a.kind, a.toStatus])).toEqual([
      ['status', 'completed'],
      ['status', 'in_transit'],
      ['items', null],
      ['created', null],
    ]);
    expect(activity.every((a) => a.by === 'Amaka Obi')).toBe(true);
  });

  it('keeps the note given at creation and with a status change', async () => {
    const { activity } = await service.getTransferById(t.a.companyId, transfer);

    expect(activity[1]).toMatchObject({
      fromStatus: 'pending',
      toStatus: 'in_transit',
      note: 'Driver collected at 11',
    });
    expect(activity[0].note).toBeNull();
    // The note it was created with survives the one that replaced it.
    expect(activity[3].note).toBe('For the Ikoyi window');
  });

  it('says what an items edit changed against the list before it', async () => {
    const { activity } = await service.getTransferById(t.a.companyId, transfer);
    const byId = (changes: (typeof activity)[number]['itemChanges']) =>
      Object.fromEntries(
        changes.map((c) => [c.productVariantId, [c.before, c.after]]),
      );

    expect(byId(activity[3].itemChanges)).toEqual({
      [green]: [0, 5],
      [cream]: [0, 3],
    });
    expect(byId(activity[2].itemChanges)).toEqual({
      [cream]: [3, 1],
      [blue]: [0, 4],
    });
    expect(
      activity[2].itemChanges.find((c) => c.productVariantId === blue),
    ).toMatchObject({
      productName: 'Wallace Throw',
      variantTitle: 'Blue',
      sku: 'WT-BLU',
    });
  });

  it('leaves earlier quantities unknown when creation was not logged', async () => {
    const { activity } = await service.getTransferById(t.a.companyId, unlogged);

    expect(activity).toHaveLength(1);
    expect(activity[0].itemChanges).toEqual([
      expect.objectContaining({
        productVariantId: green,
        before: null,
        after: 2,
      }),
    ]);
  });

  it("does not open another company's transfer", async () => {
    await expect(
      service.getTransferById(t.b.companyId, transfer),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});
