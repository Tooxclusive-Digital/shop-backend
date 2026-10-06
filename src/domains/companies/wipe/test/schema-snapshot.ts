import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { FkEdge, FkRule } from '../company-wipe';

const RULES: Record<string, FkRule> = {
  'no action': 'a',
  restrict: 'r',
  cascade: 'c',
  'set null': 'n',
  'set default': 'd',
};

/**
 * The schema as of the latest Drizzle migration, shaped like what the
 * wipes read from Postgres, so the tests check the real tables and keys.
 */
export function loadSchemaSnapshot(): {
  columns: Map<string, Set<string>>;
  edges: FkEdge[];
} {
  const meta = join(
    __dirname,
    '../../../../infrastructure/drizzle/generated/meta',
  );
  const journal = JSON.parse(readFileSync(join(meta, '_journal.json'), 'utf8'));
  const last = journal.entries[journal.entries.length - 1];
  const snapshot = JSON.parse(
    readFileSync(
      join(meta, `${String(last.idx).padStart(4, '0')}_snapshot.json`),
      'utf8',
    ),
  );

  const columns = new Map<string, Set<string>>();
  const edges: FkEdge[] = [];
  for (const t of Object.values<any>(snapshot.tables)) {
    columns.set(t.name, new Set(Object.keys(t.columns)));
    for (const fk of Object.values<any>(t.foreignKeys)) {
      edges.push({
        child: t.name,
        parent: fk.tableTo,
        rule: RULES[fk.onDelete ?? 'no action'],
        childColumn: fk.columnsFrom.length === 1 ? fk.columnsFrom[0] : null,
        parentColumn: fk.columnsTo.length === 1 ? fk.columnsTo[0] : null,
      });
    }
  }
  return { columns, edges };
}

/** The tables a delete from `from` cascades into, itself included. */
export function cascadeReach(edges: FkEdge[], from: string): Set<string> {
  const seen = new Set([from]);
  const stack = [from];
  while (stack.length) {
    const n = stack.pop()!;
    for (const e of edges) {
      if (e.rule === 'c' && e.parent === n && !seen.has(e.child)) {
        seen.add(e.child);
        stack.push(e.child);
      }
    }
  }
  return seen;
}

/**
 * Restrict violations in a delete order: a table emptied while rows that
 * restrict what it deletes (directly or by cascade) are still there.
 */
export function restrictViolations(
  order: string[],
  edges: FkEdge[],
  alreadyGone: Set<string> = new Set(),
): string[] {
  const pos = new Map(order.map((t, i) => [t, i]));
  const reach = new Map(order.map((t) => [t, cascadeReach(edges, t)]));
  const out: string[] = [];
  for (const e of edges) {
    if ((e.rule !== 'r' && e.rule !== 'a') || e.child === e.parent) continue;
    if (alreadyGone.has(`${e.child}.${e.childColumn}`)) continue;
    for (const t of order) {
      if (t === e.child || !reach.get(t)!.has(e.parent)) continue;
      if (!pos.has(e.child) || pos.get(t)! < pos.get(e.child)!) {
        out.push(`${t} is emptied while ${e.child} still holds ${e.parent}`);
      }
    }
  }
  return out;
}
