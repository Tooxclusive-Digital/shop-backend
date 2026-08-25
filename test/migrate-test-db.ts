/**
 * Applies the migration chain to the e2e test database.
 *
 * Refuses to run against anything that is not a local *_test database —
 * the app's own DATABASE_URL points at a remote Railway instance holding
 * real dev data, and this script issues schema DDL.
 */
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { readFileSync } from 'fs';
import { join } from 'path';
import { assertSafeTestDatabase } from './e2e/assert-safe-test-db';

async function main() {
  const url = assertSafeTestDatabase();
  const pool = new Pool({ connectionString: url, ssl: false });
  const db = drizzle(pool);

  // The chain references company_role_enum without ever creating it — see
  // test/e2e/bootstrap-missing-types.sql. Must run before migration 0000.
  await pool.query(
    readFileSync(join(__dirname, 'e2e', 'bootstrap-missing-types.sql'), 'utf8'),
  );

  await migrate(db, {
    migrationsFolder: './src/infrastructure/drizzle/generated',
  });
  await pool.end();
  console.log('MIGRATIONS APPLIED');
}

main().catch((e) => {
  console.error('MIGRATION FAILED:', e.message);
  process.exit(1);
});
