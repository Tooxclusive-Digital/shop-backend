import type { ReportData, ReportRow } from './report-data.types';
import { sheetNames } from './sheet-names';

type Col = { field: string; title: string };

export const NO_LOCATION = 'No location';

/**
 * A report's export split by location, as Stock Valuation's is: each
 * location's rows with its total under them, then a total for all of
 * them. Excel gets a Summary sheet (one row per location and the total)
 * and a sheet per location; CSV runs the locations one after another.
 * One location, or the report filtered to one, is just that location
 * and its total.
 *
 * Reads `locationId` and `location` off each row; a row with no
 * location id goes under "No location", last. A location's total adds
 * up the same fields the report's own totals row does, so the sections
 * and the all-locations line agree with the screen.
 *
 * Null when no row has a location (a merchant who has none), so the
 * export stays the plain table it was.
 */
export function splitByLocation(
  data: ReportData,
  opts: {
    /** Adds a column to the summary counting each location's rows,
     * e.g. "Payments". */
    countTitle?: string;
  } = {},
): { columns: Col[]; csvRows: ReportRow[]; sheets: SplitSheet[] } | null {
  if (!data.rows.some((r) => r.locationId)) return null;

  const columns: Col[] = data.columns.map((c) => ({
    field: c.field,
    title: c.title,
  }));
  const labelField = columns[0].field;
  // The fields the report totals, in column order.
  const summed = columns.filter(
    (c) => typeof data.totals?.[c.field] === 'number',
  );

  const groups = new Map<string, { name: string; rows: ReportRow[] }>();
  for (const row of data.rows) {
    const id = String(row.locationId ?? '');
    const name = id
      ? String(row.location ?? '').trim() || 'Unnamed location'
      : NO_LOCATION;
    const g = groups.get(id) ?? { name, rows: [] };
    g.rows.push(row);
    groups.set(id, g);
  }
  const sections = [...groups.entries()]
    .sort(([aId, a], [bId, b]) =>
      !aId !== !bId ? (aId ? -1 : 1) : a.name.localeCompare(b.name),
    )
    .map(([, g]) => g);

  // Money is in major units with two decimals; rounding keeps a long
  // column from ending in ...0000000002.
  const sum = (rows: ReportRow[], field: string) =>
    Math.round(rows.reduce((s, r) => s + Number(r[field] ?? 0), 0) * 100) / 100;
  const totalRow = (label: string, rows: ReportRow[]): ReportRow => {
    const row: ReportRow = {};
    for (const c of columns) row[c.field] = '';
    row[labelField] = label;
    for (const c of summed) row[c.field] = sum(rows, c.field);
    return row;
  };
  const several = sections.length > 1;

  // CSV: the locations one after another, a blank line between them.
  const csvRows: ReportRow[] = [];
  sections.forEach((g, i) => {
    if (i > 0) csvRows.push({});
    csvRows.push(...g.rows, totalRow(`Total: ${g.name}`, g.rows));
  });
  if (several) {
    csvRows.push({}, totalRow('Total: All locations', data.rows));
  }

  const summaryColumns: Col[] = [
    { field: 'location', title: 'Location' },
    ...(opts.countTitle ? [{ field: 'count', title: opts.countTitle }] : []),
    ...summed.map((c) => ({ field: `sum_${c.field}`, title: c.title })),
  ];
  const summaryRow = (name: string, rows: ReportRow[]): ReportRow => {
    const row: ReportRow = { location: name, count: rows.length };
    for (const c of summed) row[`sum_${c.field}`] = sum(rows, c.field);
    return row;
  };
  const sheets = sheetNames([
    ...(several
      ? [
          {
            sheetName: 'Summary',
            columns: summaryColumns,
            rows: [
              ...sections.map((g) => summaryRow(g.name, g.rows)),
              summaryRow('All locations', data.rows),
            ],
          },
        ]
      : []),
    ...sections.map((g) => ({
      sheetName: g.name,
      columns,
      rows: [...g.rows, totalRow(`Total: ${g.name}`, g.rows)],
    })),
  ]);

  return { columns, csvRows, sheets };
}

export type SplitSheet = {
  sheetName: string;
  columns: Col[];
  rows: ReportRow[];
};
