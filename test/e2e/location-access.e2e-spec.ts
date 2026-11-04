/**
 * Acting at a location (step 5): a person may only act at locations
 * they're assigned to. locations.all and the Expo app (no "Mozilla/" in
 * its User-Agent) pass, and a request without a location isn't checked.
 */
import { randomUUID } from 'crypto';
import { ForbiddenException } from '@nestjs/common';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from 'src/infrastructure/drizzle/schema';
import { LocationAccessService } from 'src/domains/iam/location-access/location-access.service';
import { closePool, getPool } from './harness';
import { cleanupTenants, seedTwoTenants, TwoTenants } from './fixtures';

const BROWSER = 'Mozilla/5.0 (Macintosh) Chrome/156.0';
const APP = 'okhttp/4.12.0';

describe('acting at a location', () => {
  let pool: Pool;
  let access: LocationAccessService;
  let t: TwoTenants;
  const store = randomUUID();
  const ikeja = randomUUID();
  const lekki = randomUUID();

  const person = (permissions: string[] = []) => ({
    id: t.a.userId,
    permissions,
  });

  beforeAll(async () => {
    pool = getPool();
    await cleanupTenants(pool);
    access = Reflect.construct(LocationAccessService, [
      drizzle(pool, { schema }),
    ]) as LocationAccessService;
    t = await seedTwoTenants(pool);
    await pool.query(
      `INSERT INTO stores (id, company_id, name, slug, default_currency)
       VALUES ($1, $2, 'Ivory Lane', $3, 'NGN')`,
      [store, t.a.companyId, `ivory-${store.slice(0, 8)}`],
    );
    await pool.query(
      `INSERT INTO inventory_locations (id, company_id, store_id, name)
       VALUES ($1, $3, $4, 'Ikeja'), ($2, $3, $4, 'Lekki')`,
      [ikeja, lekki, t.a.companyId, store],
    );
    await pool.query(
      `INSERT INTO user_locations (id, company_id, user_id, location_id, is_home)
       VALUES ($1, $2, $3, $4, true)`,
      [randomUUID(), t.a.companyId, t.a.userId, ikeja],
    );
  });

  afterAll(async () => {
    await cleanupTenants(pool);
    await closePool();
  });

  it('lets them act at their own location', async () => {
    await expect(
      access.assertCanActAt(person(), BROWSER, ikeja),
    ).resolves.toBeUndefined();
  });

  it("refuses a location that isn't theirs, even alongside theirs", async () => {
    await expect(
      access.assertCanActAt(person(), BROWSER, lekki),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      access.assertCanActAt(person(), BROWSER, ikeja, lekki),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('lets locations.all and the Expo app through', async () => {
    await expect(
      access.assertCanActAt(person(['locations.all']), BROWSER, lekki),
    ).resolves.toBeUndefined();
    await expect(
      access.assertCanActAt(person(), APP, lekki),
    ).resolves.toBeUndefined();
  });

  it("doesn't check a request without a location", async () => {
    await expect(
      access.assertCanActAt(person(), BROWSER, undefined, null),
    ).resolves.toBeUndefined();
  });
});
