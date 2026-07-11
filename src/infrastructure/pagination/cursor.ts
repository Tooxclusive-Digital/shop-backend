import { BadRequestException } from '@nestjs/common';

/**
 * Keyset (cursor) pagination over (createdAt DESC, id DESC).
 *
 * The cursor encodes the sort key of the last row served; the next page
 * seeks directly to rows strictly after it — O(log n + page) per page via
 * the backing composite index, regardless of how deep the caller is.
 * Unlike OFFSET, concurrent inserts can't shift page boundaries, so bulk
 * syncs see no duplicates or gaps.
 */
export type CursorKey = { t: string; id: string };

export function encodeCursor(row: {
  createdAt: Date | string | null;
  id: string;
}): string {
  const t =
    row.createdAt instanceof Date
      ? row.createdAt.toISOString()
      : new Date(row.createdAt ?? 0).toISOString();
  return Buffer.from(JSON.stringify({ t, id: row.id })).toString('base64url');
}

export function decodeCursor(raw: string): CursorKey {
  try {
    const parsed = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
    if (
      typeof parsed?.t !== 'string' ||
      typeof parsed?.id !== 'string' ||
      Number.isNaN(Date.parse(parsed.t))
    ) {
      throw new Error('bad cursor');
    }
    return { t: parsed.t, id: parsed.id };
  } catch {
    throw new BadRequestException('Invalid cursor');
  }
}

/**
 * Rows are fetched with limit+1 to detect whether a next page exists.
 * Returns the trimmed page and the cursor for the next one (null = done).
 */
export function sliceCursorPage<
  T extends { createdAt: Date | string | null; id: string },
>(rows: T[], limit: number): { data: T[]; nextCursor: string | null } {
  if (rows.length <= limit) return { data: rows, nextCursor: null };
  const data = rows.slice(0, limit);
  return { data, nextCursor: encodeCursor(data[data.length - 1]) };
}
