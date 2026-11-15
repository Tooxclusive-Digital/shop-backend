import { sql, SQL } from 'drizzle-orm';
import { db } from 'src/infrastructure/drizzle/types/drizzle';

const DAY_MS = 86_400_000;
/** Lagos is UTC+1 all year (no daylight saving). */
const LAGOS_OFFSET_MS = 3_600_000;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Window = { startMs: number; targetMs: number };

type DatedTable = {
  name: string;
  /** Keyed by company_id, or only by store_id (blog_posts). */
  scope: 'company' | 'store';
  hasCreatedAt: boolean;
  stamps: string[];
  dates: string[];
};

/**
 * Gives the demo store a past (docs/demo/plan.md).
 *
 * Everything is built today, through the real services, so the history is
 * as real as a merchant's. Each piece of it runs inside `at(when, …)`,
 * which notes the stretch of real time it ran in; `apply()` then moves
 * everything written in each stretch back to its `when`, across every
 * table that has a company_id:
 *
 * - a timestamp written during a stretch moves with that stretch, so an
 *   order paid in a later story keeps its own date for paidAt;
 * - any other date on a row created in a stretch (a due date, an expiry)
 *   moves with the row, so it stays the same distance from it;
 * - rows written before the first stretch (the sign-up, the plan) stay
 *   as they are.
 *
 * Stretches run back to back with no gaps, so a write that lands just
 * after its story (an event listener, a notification) still belongs to it.
 */
export class DemoTimeline {
  private readonly windows: Window[] = [];
  private endMs: number | null = null;

  constructor(private readonly db: db) {}

  /** `daysAgo` days back from today in Lagos, at that Lagos time. */
  static lagos(daysAgo: number, hour: number, minute = 0): Date {
    const now = new Date(Date.now() + LAGOS_OFFSET_MS);
    return new Date(
      Date.UTC(
        now.getUTCFullYear(),
        now.getUTCMonth(),
        now.getUTCDate() - daysAgo,
        hour,
        minute,
      ) - LAGOS_OFFSET_MS,
    );
  }

  /** Runs `fn` now, to be moved back to `when` by apply(). */
  async at<T>(when: Date, fn: () => Promise<T>): Promise<T> {
    if (this.endMs !== null) throw new Error('Timeline already applied');
    // A quiet moment either side of the boundary, so nothing written by
    // the previous story's stragglers straddles it.
    await sleep(10);
    const startMs = await this.clock();
    await sleep(10);
    this.windows.push({ startMs, targetMs: when.getTime() });
    return fn();
  }

  /** Moves everything back to its story's date. One transaction. */
  async apply(companyId: string): Promise<{ tables: number }> {
    if (!this.windows.length) return { tables: 0 };
    await sleep(50);
    this.endMs = await this.clock();
    const tables = await this.datedTables();

    const rows = this.windows.map((w, i) => {
      const endMs = this.windows[i + 1]?.startMs ?? this.endMs!;
      const deltaSecs = (w.startMs - w.targetMs) / 1000;
      const days = lagosDay(w.startMs) - lagosDay(w.targetMs);
      return sql`(to_timestamp(${w.startMs / 1000}::float8), to_timestamp(${endMs / 1000}::float8), make_interval(secs => ${deltaSecs}::float8), ${days}::int)`;
    });
    const firstStart = sql`to_timestamp(${this.windows[0].startMs / 1000}::float8)`;

    await this.db.transaction(async (tx) => {
      await tx.execute(
        sql`CREATE TEMP TABLE demo_windows (s timestamptz NOT NULL, e timestamptz NOT NULL, delta interval NOT NULL, days int NOT NULL) ON COMMIT DROP`,
      );
      await tx.execute(
        sql`INSERT INTO demo_windows (s, e, delta, days) VALUES ${sql.join(rows, sql`, `)}`,
      );
      for (const t of tables) {
        const statement = this.shiftStatement(t, companyId, firstStart);
        if (statement) await tx.execute(statement);
      }
    });
    return { tables: tables.length };
  }

  private shiftStatement(
    t: DatedTable,
    companyId: string,
    firstStart: SQL,
  ): SQL | null {
    const x = (col: string) => sql`x.${sql.identifier(col)}`;
    const inWindow = (col: string, what: 'delta' | 'days') =>
      sql`(SELECT w.${sql.raw(what)} FROM demo_windows w WHERE ${x(col)} >= w.s AND ${x(col)} < w.e LIMIT 1)`;

    const sets: SQL[] = [];
    for (const col of t.stamps) {
      const fallback = t.hasCreatedAt
        ? sql`, ${inWindow('created_at', 'delta')}`
        : sql``;
      sets.push(
        sql`${sql.identifier(col)} = ${x(col)} - COALESCE(${inWindow(col, 'delta')}${fallback}, interval '0')`,
      );
    }
    if (t.hasCreatedAt) {
      for (const col of t.dates) {
        sets.push(
          sql`${sql.identifier(col)} = ${x(col)} - COALESCE(${inWindow('created_at', 'days')}, 0)`,
        );
      }
    }
    if (!sets.length) return null;

    // Only rows the stories could have touched.
    const touched = sql.join(
      t.stamps.map((col) => sql`${x(col)} >= ${firstStart}`),
      sql` OR `,
    );
    const owned =
      t.scope === 'company'
        ? sql`x.company_id = ${companyId}`
        : sql`x.store_id IN (SELECT id FROM stores WHERE company_id = ${companyId})`;
    return sql`UPDATE ${sql.identifier(t.name)} AS x SET ${sql.join(sets, sql`, `)} WHERE ${owned} AND (${touched})`;
  }

  /**
   * Tables with at least one date or time column that belong to a company:
   * by company_id, or (blog_posts) only by store_id.
   */
  private async datedTables(): Promise<DatedTable[]> {
    const res = await this.db.execute(sql`
      SELECT c.table_name AS name,
        bool_or(EXISTS (
          SELECT 1 FROM information_schema.columns k
          WHERE k.table_schema = 'public' AND k.table_name = c.table_name
            AND k.column_name = 'company_id'
        )) AS by_company,
        coalesce(array_agg(c.column_name::text) FILTER (WHERE c.data_type LIKE 'timestamp%'), '{}') AS stamps,
        coalesce(array_agg(c.column_name::text) FILTER (WHERE c.data_type = 'date'), '{}') AS dates
      FROM information_schema.columns c
      WHERE c.table_schema = 'public'
        AND (c.data_type LIKE 'timestamp%' OR c.data_type = 'date')
        AND EXISTS (
          SELECT 1 FROM information_schema.columns k
          WHERE k.table_schema = 'public' AND k.table_name = c.table_name
            AND k.column_name IN ('company_id', 'store_id')
        )
        AND c.table_name IN (
          SELECT table_name FROM information_schema.tables
          WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
        )
      GROUP BY c.table_name
      ORDER BY c.table_name`);
    return (
      res.rows as {
        name: string;
        by_company: boolean;
        stamps: string[];
        dates: string[];
      }[]
    ).map((r) => ({
      name: r.name,
      scope: r.by_company ? 'company' : 'store',
      stamps: r.stamps,
      dates: r.dates,
      hasCreatedAt: r.stamps.includes('created_at'),
    }));
  }

  private async clock(): Promise<number> {
    const res = await this.db.execute(
      sql`SELECT (extract(epoch FROM clock_timestamp()) * 1000)::float8 AS ms`,
    );
    return Number((res.rows[0] as { ms: number | string }).ms);
  }
}

/** Days since the epoch, counted in Lagos time. */
function lagosDay(ms: number): number {
  return Math.floor((ms + LAGOS_OFFSET_MS) / DAY_MS);
}
