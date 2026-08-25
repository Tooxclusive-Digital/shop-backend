/**
 * Guardrail: the e2e suite seeds and deletes rows, and the schema carries
 * 196 `onDelete: 'cascade'` rules hanging off `companies`. Pointed at the
 * wrong database, a teardown would cascade through real merchant data.
 *
 * The app's normal DATABASE_URL is a remote Railway instance. This check
 * makes it impossible for the destructive suite to reach it — by accident,
 * by a stale shell env, or by a future edit to .env.test.
 *
 * Requirements, all of which must hold:
 *   - host is localhost / 127.0.0.1 (never a remote host)
 *   - database name ends in `_test`
 */
export function assertSafeTestDatabase(): string {
  const url = process.env.DATABASE_URL;

  if (!url) {
    throw new Error(
      'DATABASE_URL is not set. The e2e suite requires a local *_test database ' +
        '(see test/e2e/README or .env.test).',
    );
  }

  const redacted = url.replace(/\/\/[^@]*@/, '//***:***@');

  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error(`DATABASE_URL is not a valid URL: ${redacted}`);
  }

  const host = parsed.hostname.toLowerCase();
  const isLocal =
    host === 'localhost' || host === '127.0.0.1' || host === '::1';

  if (!isLocal) {
    throw new Error(
      `REFUSING TO RUN: e2e DATABASE_URL points at a non-local host (${host}). ` +
        `This suite writes and deletes data. Use a local *_test database. Got: ${redacted}`,
    );
  }

  const dbName = parsed.pathname.replace(/^\//, '');
  if (!dbName.endsWith('_test')) {
    throw new Error(
      `REFUSING TO RUN: e2e database name must end in "_test" (got "${dbName}"). ` +
        `This suite writes and deletes data. Got: ${redacted}`,
    );
  }

  return url;
}
