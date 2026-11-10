/**
 * A transfer's steps against a real database (docs/transfers/plan.md): the
 * origin dispatches what actually left, the destination receives what
 * arrived (over several receipts, with damage), a manager settles the
 * shortfall, and stock moves exactly once at each step. The old status
 * change maps onto the steps and can no longer move stock twice; a Sales
 * Lead's request is accepted or declined by the origin; a recall puts the
 * stock back; and each step is refused away from its own location.
 */
import { randomUUID } from 'crypto';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from 'src/infrastructure/drizzle/schema';
import { InventoryTransfersService } from 'src/domains/commerce/inventory/services/inventory-transfers.service';
import { TransferStoreMatchingService } from 'src/domains/commerce/inventory/services/transfer-store-matching.service';
import { InventoryStockService } from 'src/domains/commerce/inventory/services/inventory-stock.service';
import { InventoryLedgerService } from 'src/domains/commerce/inventory/services/inventory-ledger.service';
import { LocationAccessService } from 'src/domains/iam/location-access/location-access.service';
import { closePool, getPool } from './harness';
import {
  cleanupTenants,
  E2E_MARKER,
  seedTwoTenants,
  TwoTenants,
} from './fixtures';

const BROWSER = 'Mozilla/5.0';

describe('transfer steps', () => {
  let pool: Pool;
  let service: InventoryTransfersService;
  let t: TwoTenants;
  const sent: { userId: string; type: string; title: string }[] = [];
  const receiver = randomUUID();
  const receiverRole = randomUUID();
  const storeId = randomUUID();
  const warehouse = randomUUID();
  const lekki = randomUUID();
  const product = randomUUID();
  const green = randomUUID();
  const cream = randomUUID();

  // People: an owner-like manager (all locations), a warehouse hand at the
  // Warehouse, a Sales Lead at Lekki. Ids are the tenant's user, given
  // different permission lists per test.
  const manager = () => ({
    id: t.a.userId,
    companyId: t.a.companyId,
    permissions: [
      'locations.all',
      'inventory.transfers.dispatch',
      'inventory.transfers.receive',
      'inventory.transfers.resolve',
    ],
  });
  const atLocation = (perms: string[]) => ({
    id: t.a.userId,
    companyId: t.a.companyId,
    permissions: perms,
  });

  const as = (user: any, userAgent = BROWSER) =>
    ({ user, userAgent, ip: '127.0.0.1' }) as any;

  const stock = async (locationId: string, variantId = green) => {
    const { rows } = await pool.query(
      `SELECT available FROM inventory_items WHERE location_id = $1 AND product_variant_id = $2`,
      [locationId, variantId],
    );
    return Number(rows[0]?.available ?? 0);
  };

  const setStock = (locationId: string, variantId: string, qty: number) =>
    pool.query(
      `INSERT INTO inventory_items (id, company_id, store_id, product_variant_id, location_id, available, reserved, safety_stock)
       VALUES ($1, $2, $3, $4, $5, $6, 0, 0)
       ON CONFLICT (store_id, product_variant_id, location_id) DO UPDATE SET available = EXCLUDED.available`,
      [randomUUID(), t.a.companyId, storeId, variantId, locationId, qty],
    );

  const draft = async (lines: [string, number][]) => {
    const id = randomUUID();
    await pool.query(
      `INSERT INTO inventory_transfers (id, company_id, from_location_id, to_location_id, status)
       VALUES ($1, $2, $3, $4, 'pending')`,
      [id, t.a.companyId, warehouse, lekki],
    );
    for (const [variantId, qty] of lines) {
      await pool.query(
        `INSERT INTO inventory_transfer_items (id, transfer_id, product_variant_id, quantity)
         VALUES ($1, $2, $3, $4)`,
        [randomUUID(), id, variantId, qty],
      );
    }
    return id;
  };

  const status = async (id: string) =>
    (
      await pool.query(`SELECT status FROM inventory_transfers WHERE id = $1`, [
        id,
      ])
    ).rows[0]?.status;

  const cleanup = async () => {
    await pool.query(`DELETE FROM users WHERE email LIKE $1`, [
      `${E2E_MARKER}-bisi-%`,
    ]);
    await pool.query(
      `DELETE FROM inventory_movements WHERE company_id IN
         (SELECT id FROM companies WHERE name LIKE $1)`,
      [`${E2E_MARKER}-%`],
    );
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
    const db = drizzle(pool, { schema });
    const cache = {
      getOrSetVersioned: (_c: string, _k: unknown, fn: () => unknown) => fn(),
      bumpCompanyVersion: async () => undefined,
    };
    const audit = { logAction: async () => undefined };
    const ledger = new InventoryLedgerService(db as any);
    const stockService = Reflect.construct(InventoryStockService, [
      db,
      cache,
      audit,
      {},
      ledger,
    ]);
    service = Reflect.construct(InventoryTransfersService, [
      db,
      cache,
      audit,
      {},
      stockService,
      ledger,
      new LocationAccessService(db as any),
      new TransferStoreMatchingService(db as any),
      {
        create: async (n: any) => {
          sent.push({ userId: n.userId, type: n.type, title: n.title });
        },
      },
    ]) as InventoryTransfersService;

    t = await seedTwoTenants(pool);
    const companyId = t.a.companyId;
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
       VALUES ($1, $3, $4, $5, 'Green', 'WT-GRN-S', 30000),
              ($2, $3, $4, $5, 'Cream', 'WT-CRM-S', 30000)`,
      [green, cream, companyId, storeId, product],
    );

    // Someone who works at Lekki and can receive: who a dispatch to Lekki
    // should reach.
    await pool.query(
      `INSERT INTO permissions (id, key) VALUES ($1, 'inventory.transfers.receive')
       ON CONFLICT (key) DO NOTHING`,
      [randomUUID()],
    );
    await pool.query(
      `INSERT INTO company_roles (id, company_id, name, is_system) VALUES ($1, $2, 'staff', false)`,
      [receiverRole, companyId],
    );
    await pool.query(
      `INSERT INTO company_role_permissions (id, company_role_id, permission_id)
       SELECT $1, $2, id FROM permissions WHERE key = 'inventory.transfers.receive'`,
      [randomUUID(), receiverRole],
    );
    await pool.query(
      `INSERT INTO users (id, email, password, first_name, company_id, company_role_id, is_verified, is_active)
       VALUES ($1, $2, 'not-a-real-hash', 'Bisi', $3, $4, true, true)`,
      [
        receiver,
        `${E2E_MARKER}-bisi-${receiver.slice(0, 8)}@example.test`,
        companyId,
        receiverRole,
      ],
    );
    await pool.query(
      `INSERT INTO user_locations (id, company_id, user_id, location_id, is_home) VALUES ($1, $2, $3, $4, true)`,
      [randomUUID(), companyId, receiver, lekki],
    );
  });

  afterAll(async () => {
    await cleanup();
    await closePool();
  });

  beforeEach(async () => {
    await setStock(warehouse, green, 20);
    await setStock(warehouse, cream, 20);
    await setStock(lekki, green, 0);
    await setStock(lekki, cream, 0);
    await pool.query(`DELETE FROM user_locations WHERE user_id = $1`, [
      t.a.userId,
    ]);
  });

  it('dispatches what left, receives over two goes with damage, and a manager settles the rest', async () => {
    const id = await draft([[green, 10]]);

    await service.dispatchTransfer(
      t.a.companyId,
      id,
      { items: [{ productVariantId: green, quantity: 8 }], notes: 'Van 2' },
      as(manager()),
    );
    expect(await status(id)).toBe('in_transit');
    expect(await stock(warehouse)).toBe(12);
    expect(await stock(lekki)).toBe(0);

    let after = await service.receiveTransfer(
      t.a.companyId,
      id,
      { items: [{ productVariantId: green, received: 5, damaged: 1 }] },
      as(manager()),
    );
    expect(after.status).toBe('partially_received');
    expect(await stock(lekki)).toBe(5);
    expect(after.items[0]).toMatchObject({
      quantityDispatched: 8,
      quantityReceived: 5,
      quantityDamaged: 1,
      quantityShortfall: 3,
    });

    // 8 sent, 5 in, 1 damaged: 2 more can arrive, not 3.
    await expect(
      service.receiveTransfer(
        t.a.companyId,
        id,
        { items: [{ productVariantId: green, received: 3 }] },
        as(manager()),
      ),
    ).rejects.toThrow(BadRequestException);

    after = await service.receiveTransfer(
      t.a.companyId,
      id,
      { items: [{ productVariantId: green, received: 2 }] },
      as(manager()),
    );
    expect(after.status).toBe('partially_received');
    expect(await stock(lekki)).toBe(7);

    // The damaged one is written off: done, and nothing more moves.
    after = await service.resolveShortfall(
      t.a.companyId,
      id,
      { items: [{ productVariantId: green, writeOff: 1 }] },
      as(manager()),
    );
    expect(after.status).toBe('completed');
    expect(await stock(warehouse)).toBe(12);
    expect(await stock(lekki)).toBe(7);

    // A finished transfer can't be dispatched or received again.
    await expect(
      service.dispatchTransfer(t.a.companyId, id, {}, as(manager())),
    ).rejects.toThrow(BadRequestException);
  });

  it('a dispatch tells the people at the destination who can receive', async () => {
    sent.length = 0;
    const id = await draft([[green, 2]]);
    await service.dispatchTransfer(t.a.companyId, id, {}, as(manager()));
    // Fire and forget: let the notification calls land.
    await new Promise((r) => setTimeout(r, 200));
    expect(sent).toEqual([
      expect.objectContaining({
        userId: receiver,
        type: 'transfer_dispatched',
        title: 'Stock on its way to Lekki showroom',
      }),
    ]);
  });

  it('returns a shortfall to the origin', async () => {
    const id = await draft([[green, 4]]);
    await service.dispatchTransfer(t.a.companyId, id, {}, as(manager()));
    await service.receiveTransfer(
      t.a.companyId,
      id,
      { items: [{ productVariantId: green, received: 3 }] },
      as(manager()),
    );
    const after = await service.resolveShortfall(
      t.a.companyId,
      id,
      { items: [{ productVariantId: green, returnToOrigin: 1 }] },
      as(manager()),
    );
    expect(after.status).toBe('completed');
    expect(await stock(warehouse)).toBe(17);
    expect(await stock(lekki)).toBe(3);
  });

  it('the old status change moves stock once and never back', async () => {
    const id = await draft([[green, 5]]);
    const legacy = (to: string) =>
      service.updateTransferStatus(
        t.a.companyId,
        id,
        { status: to as any },
        manager() as any,
        '127.0.0.1',
        BROWSER,
      );

    await legacy('completed');
    expect(await status(id)).toBe('completed');
    expect(await stock(warehouse)).toBe(15);
    expect(await stock(lekki)).toBe(5);

    // Completing again does nothing; going back is refused.
    await legacy('completed');
    expect(await stock(lekki)).toBe(5);
    await expect(legacy('pending')).rejects.toThrow(BadRequestException);
    await expect(legacy('cancelled')).rejects.toThrow(BadRequestException);
    expect(await stock(warehouse)).toBe(15);
  });

  it('receives a transfer marked in transit before dispatch moved stock', async () => {
    const id = await draft([[cream, 6]]);
    await pool.query(
      `UPDATE inventory_transfers SET status = 'in_transit' WHERE id = $1`,
      [id],
    );
    const after = await service.updateTransferStatus(
      t.a.companyId,
      id,
      { status: 'completed' },
      manager() as any,
      '127.0.0.1',
      BROWSER,
    );
    expect(after.status).toBe('completed');
    expect(await stock(warehouse, cream)).toBe(14);
    expect(await stock(lekki, cream)).toBe(6);
  });

  it('a Sales Lead requests for their own shop; the origin declines or accepts', async () => {
    const lead = atLocation(['inventory.transfers.request']);
    await pool.query(
      `INSERT INTO user_locations (id, company_id, user_id, location_id, is_home) VALUES ($1, $2, $3, $4, true)`,
      [randomUUID(), t.a.companyId, t.a.userId, lekki],
    );

    // Not for a shop they don't work at.
    await expect(
      service.requestTransfer(
        t.a.companyId,
        {
          fromLocationId: lekki,
          toLocationId: warehouse,
          items: [{ productVariantId: green, quantity: 2 }],
        },
        as(lead),
      ),
    ).rejects.toThrow(ForbiddenException);

    const asked = await service.requestTransfer(
      t.a.companyId,
      {
        fromLocationId: warehouse,
        toLocationId: lekki,
        items: [{ productVariantId: green, quantity: 2 }],
      },
      as(lead),
    );
    expect(asked.status).toBe('requested');
    expect(asked.requestedBy).toBe(t.a.userId);
    expect(await stock(warehouse)).toBe(20);

    const declined = await service.declineRequest(
      t.a.companyId,
      asked.id,
      { reason: 'Out of season' },
      as(manager()),
    );
    expect(declined.status).toBe('cancelled');
    expect(declined.cancelReason).toBe('Out of season');

    const again = await service.requestTransfer(
      t.a.companyId,
      {
        fromLocationId: warehouse,
        toLocationId: lekki,
        items: [{ productVariantId: green, quantity: 2 }],
      },
      as(lead),
    );
    const accepted = await service.acceptRequest(
      t.a.companyId,
      again.id,
      {},
      as(manager()),
    );
    expect(accepted.status).toBe('pending');
  });

  it('a recall puts dispatched stock back at the origin', async () => {
    const id = await draft([[green, 7]]);
    await service.dispatchTransfer(t.a.companyId, id, {}, as(manager()));
    expect(await stock(warehouse)).toBe(13);
    const after = await service.recallTransfer(
      t.a.companyId,
      id,
      { reason: 'Wrong shop' },
      as(manager()),
    );
    expect(after.status).toBe('cancelled');
    expect(await stock(warehouse)).toBe(20);
    expect(await stock(lekki)).toBe(0);
  });

  it('each step only at its own location', async () => {
    const id = await draft([[green, 3]]);
    // Works at Lekki only: can't dispatch from the Warehouse.
    await pool.query(
      `INSERT INTO user_locations (id, company_id, user_id, location_id, is_home) VALUES ($1, $2, $3, $4, true)`,
      [randomUUID(), t.a.companyId, t.a.userId, lekki],
    );
    const lekkiHand = atLocation([
      'inventory.transfers.dispatch',
      'inventory.transfers.receive',
    ]);
    await expect(
      service.dispatchTransfer(t.a.companyId, id, {}, as(lekkiHand)),
    ).rejects.toThrow(ForbiddenException);
    expect(await stock(warehouse)).toBe(20);

    // Once a manager sends it, Lekki can receive it.
    await service.dispatchTransfer(t.a.companyId, id, {}, as(manager()));
    const after = await service.receiveTransfer(
      t.a.companyId,
      id,
      { items: [{ productVariantId: green, received: 3 }] },
      as(lekkiHand),
    );
    expect(after.status).toBe('completed');

    // Sending and receiving in one go is for owners and managers only.
    const other = await draft([[green, 1]]);
    await expect(
      service.dispatchTransfer(
        t.a.companyId,
        other,
        { receiveNow: true },
        as(lekkiHand),
      ),
    ).rejects.toThrow(ForbiddenException);
    const quick = await service.dispatchTransfer(
      t.a.companyId,
      other,
      { receiveNow: true },
      as(manager()),
    );
    expect(quick.status).toBe('completed');
  });
});
