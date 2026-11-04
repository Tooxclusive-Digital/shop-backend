/**
 * The locations people work at, on top of store access. A person sees the
 * active locations they're assigned to, in stores they can use; with
 * locations.all, every active location in those stores. Where they're
 * working defaults to home and can only move to one of theirs. Assigning a
 * location in a store they lack adds that store's access, and nothing
 * crosses companies.
 */
import { randomUUID } from 'crypto';
import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from 'src/infrastructure/drizzle/schema';
import { UserLocationsService } from 'src/domains/auth/services/user-locations.service';
import { UserStoreAccessService } from 'src/domains/auth/services/user-store-access.service';
import { CompanyAccessService } from 'src/domains/iam/permissions/company-access.service';
import { closePool, getPool } from './harness';
import { cleanupTenants, seedTwoTenants, TwoTenants } from './fixtures';

describe('user locations', () => {
  let pool: Pool;
  let service: UserLocationsService;
  let t: TwoTenants;

  const lagos = randomUUID();
  const abujaStore = randomUUID();
  const warehouse = randomUUID();
  const ikeja = randomUUID();
  const closed = randomUUID();
  const abuja = randomUUID();
  const otherStore = randomUUID();
  const otherLocation = randomUUID();

  const person = (permissions: string[] = []) => ({
    id: t.a.userId,
    companyId: t.a.companyId,
    permissions,
  });

  beforeAll(async () => {
    pool = getPool();
    await cleanupTenants(pool);
    const db = drizzle(pool, { schema });
    service = Reflect.construct(UserLocationsService, [
      db,
      Reflect.construct(UserStoreAccessService, [db]),
    ]) as UserLocationsService;
    t = await seedTwoTenants(pool);

    await pool.query(
      `INSERT INTO stores (id, company_id, name, slug, default_currency) VALUES
         ($1, $3, 'Ivory Lane Lagos', $4, 'NGN'),
         ($2, $3, 'Ivory Lane Abuja', $5, 'NGN'),
         ($6, $7, 'Other Co', $8, 'NGN')`,
      [
        lagos,
        abujaStore,
        t.a.companyId,
        `lagos-${lagos.slice(0, 8)}`,
        `abuja-${abujaStore.slice(0, 8)}`,
        otherStore,
        t.b.companyId,
        `other-${otherStore.slice(0, 8)}`,
      ],
    );
    await pool.query(
      `INSERT INTO inventory_locations (id, company_id, store_id, name, is_default, is_active) VALUES
         ($1, $6, $7, 'Warehouse', true, true),
         ($2, $6, $7, 'Ikeja', false, true),
         ($3, $6, $7, 'Old branch', false, false),
         ($4, $6, $8, 'Abuja', true, true),
         ($5, $9, $10, 'Other Co shop', true, true)`,
      [
        warehouse,
        ikeja,
        closed,
        abuja,
        otherLocation,
        t.a.companyId,
        lagos,
        abujaStore,
        t.b.companyId,
        otherStore,
      ],
    );
    // The person has the Lagos store only, as an invite would give them.
    await pool.query(
      `INSERT INTO user_store_access (id, user_id, store_id) VALUES ($1, $2, $3)`,
      [randomUUID(), t.a.userId, lagos],
    );
  });

  afterAll(async () => {
    await cleanupTenants(pool);
    await closePool();
  });

  it('starts with no locations until assigned', async () => {
    const mine = await service.getMyLocations(person());
    expect(mine.locations).toEqual([]);
    expect(mine.currentLocationId).toBeNull();
  });

  it('lists only the assigned locations, working at home', async () => {
    await service.setMemberLocations(
      t.a.companyId,
      t.a.userId,
      { locationIds: [ikeja], homeLocationId: ikeja },
      t.a.userId,
    );

    const mine = await service.getMyLocations(person());
    expect(mine.allLocations).toBe(false);
    expect(mine.locations.map((l) => [l.name, l.isHome])).toEqual([
      ['Ikeja', true],
    ]);
    expect(mine.currentLocationId).toBe(ikeja);
  });

  it('with locations.all, lists every active location in their stores', async () => {
    const mine = await service.getMyLocations(person(['locations.all']));
    expect(mine.allLocations).toBe(true);
    // Not the inactive branch, and not Abuja: no access to that store yet.
    expect(mine.locations.map((l) => l.name)).toEqual(['Ikeja', 'Warehouse']);
    expect(mine.currentLocationId).toBe(ikeja);
  });

  it("adds a store's access when given one of its locations", async () => {
    const saved = await service.setMemberLocations(
      t.a.companyId,
      t.a.userId,
      { locationIds: [ikeja, abuja], homeLocationId: abuja },
      t.a.userId,
    );
    expect(saved.homeLocationId).toBe(abuja);

    const { rows } = await pool.query(
      `SELECT store_id FROM user_store_access
        WHERE user_id = $1 AND is_active ORDER BY store_id`,
      [t.a.userId],
    );
    expect(rows.map((r) => r.store_id).sort()).toEqual(
      [lagos, abujaStore].sort(),
    );

    const mine = await service.getMyLocations(person());
    expect(mine.locations.map((l) => l.name)).toEqual(['Abuja', 'Ikeja']);
    expect(mine.currentLocationId).toBe(abuja);
  });

  it("saves where they're working, only among their locations", async () => {
    await expect(
      service.setCurrentLocation(person(), warehouse),
    ).rejects.toBeInstanceOf(ForbiddenException);

    await service.setCurrentLocation(person(), ikeja);
    expect((await service.getMyLocations(person())).currentLocationId).toBe(
      ikeja,
    );

    // A saved choice they lose falls back to home.
    await service.setMemberLocations(
      t.a.companyId,
      t.a.userId,
      { locationIds: [abuja] },
      t.a.userId,
    );
    expect((await service.getMyLocations(person())).currentLocationId).toBe(
      abuja,
    );
  });

  it('keeps the home among the chosen locations', async () => {
    await expect(
      service.setMemberLocations(
        t.a.companyId,
        t.a.userId,
        { locationIds: [ikeja], homeLocationId: abuja },
        t.a.userId,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it("says when a member's role works at every location", async () => {
    expect(
      (await service.getMemberLocations(t.a.companyId, t.a.userId))
        .allLocations,
    ).toBe(false);

    const perm = randomUUID();
    await pool.query(
      `INSERT INTO permissions (id, key)
       SELECT $1, 'locations.all'
        WHERE NOT EXISTS (SELECT 1 FROM permissions WHERE key = 'locations.all')`,
      [perm],
    );
    await pool.query(
      `INSERT INTO company_role_permissions (id, company_role_id, permission_id)
       SELECT $1, u.company_role_id, p.id
         FROM users u, permissions p
        WHERE u.id = $2 AND p.key = 'locations.all'`,
      [randomUUID(), t.a.userId],
    );

    expect(
      (await service.getMemberLocations(t.a.companyId, t.a.userId))
        .allLocations,
    ).toBe(true);
  });

  it('flags the roles that work at every location', async () => {
    const access = Reflect.construct(CompanyAccessService, [
      drizzle(pool, { schema }),
      {
        getOrSetVersioned: (_c: string, _k: string[], fn: () => unknown) =>
          fn(),
      },
      {},
    ]) as CompanyAccessService;

    const roles = await access.getRolesByCompany(t.a.companyId);
    const { rows } = await pool.query(
      `SELECT company_role_id FROM users WHERE id = $1`,
      [t.a.userId],
    );
    // The previous test gave this person's role locations.all.
    expect(
      roles.find((r) => r.id === rows[0].company_role_id)?.allLocations,
    ).toBe(true);
    expect(roles.every((r) => typeof r.allLocations === 'boolean')).toBe(true);
  });

  it('refuses inactive locations and anything from another company', async () => {
    for (const locationIds of [[closed], [otherLocation]]) {
      await expect(
        service.setMemberLocations(
          t.a.companyId,
          t.a.userId,
          { locationIds },
          t.a.userId,
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
    }

    await expect(
      service.getMemberLocations(t.a.companyId, t.b.userId),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});
