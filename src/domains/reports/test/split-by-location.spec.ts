import type { ReportData } from '../report-data.types';
import { splitByLocation } from '../split-by-location';

/**
 * Payments Received and Sales Summary exports, split by location as
 * Stock Valuation's is: a section per location with its total, a total
 * for all of them, and an Excel Summary sheet with a sheet per location.
 */
describe('splitByLocation', () => {
  const payment = (
    date: string,
    locationId: string,
    location: string,
    amount: number,
  ) => ({
    date,
    locationId,
    location,
    method: 'Cash',
    customer: 'A customer',
    amount,
  });

  const report = (rows: ReportData['rows']): ReportData => ({
    columns: [
      { field: 'date', title: 'Date' },
      { field: 'location', title: 'Location' },
      { field: 'method', title: 'Method' },
      { field: 'customer', title: 'Customer' },
      { field: 'amount', title: 'Amount', align: 'right', money: true },
    ],
    rows,
    totals: {
      date: 'Total',
      location: '',
      method: '',
      customer: '',
      amount: rows.reduce((s, r) => s + Number(r.amount), 0),
    },
  });

  const rows = [
    payment('2026-12-02', 'lek', 'Lekki Store', 50000),
    payment('2026-12-02', '', '—', 1000),
    payment('2026-12-01', 'abj', ' Abuja Store', 20000),
    payment('2026-12-01', 'lek', 'Lekki Store', 0.1),
    payment('2026-12-01', 'lek', 'Lekki Store', 0.2),
  ];

  it('runs the locations one after another in the CSV, No location last, a total under each and one for all', () => {
    const split = splitByLocation(report(rows))!;

    expect(split.columns.map((c) => c.title)).toEqual([
      'Date',
      'Location',
      'Method',
      'Customer',
      'Amount',
    ]);
    expect(split.csvRows.map((r) => r.date ?? '')).toEqual([
      '2026-12-01',
      'Total: Abuja Store',
      '',
      '2026-12-02',
      '2026-12-01',
      '2026-12-01',
      'Total: Lekki Store',
      '',
      '2026-12-02',
      'Total: No location',
      '',
      'Total: All locations',
    ]);
    const lekkiTotal = split.csvRows[6];
    // Rounded to the kobo: 0.1 + 0.2 is not 0.30000000000000004.
    expect(lekkiTotal.amount).toBe(50000.3);
    // A total leaves the columns it doesn't add up blank.
    expect(lekkiTotal.method).toBe('');
    expect(split.csvRows[11].amount).toBe(71000.3);
  });

  it('gives Excel a Summary sheet, counting rows when asked, and a sheet per location', () => {
    const split = splitByLocation(report(rows), { countTitle: 'Payments' })!;

    expect(split.sheets.map((s) => s.sheetName)).toEqual([
      'Summary',
      'Abuja Store',
      'Lekki Store',
      'No location',
    ]);
    const summary = split.sheets[0];
    expect(summary.columns.map((c) => c.title)).toEqual([
      'Location',
      'Payments',
      'Amount',
    ]);
    expect(summary.rows).toEqual([
      { location: 'Abuja Store', count: 1, sum_amount: 20000 },
      { location: 'Lekki Store', count: 3, sum_amount: 50000.3 },
      { location: 'No location', count: 1, sum_amount: 1000 },
      { location: 'All locations', count: 5, sum_amount: 71000.3 },
    ]);
    const lekki = split.sheets[2];
    expect(lekki.rows).toHaveLength(4);
    expect(lekki.rows[3]).toEqual(
      expect.objectContaining({ date: 'Total: Lekki Store', amount: 50000.3 }),
    );
  });

  it('leaves the count out of the summary unless asked for', () => {
    const split = splitByLocation(report(rows))!;
    expect(split.sheets[0].columns.map((c) => c.title)).toEqual([
      'Location',
      'Amount',
    ]);
  });

  it('is just that location and its total when there is one', () => {
    const split = splitByLocation(
      report([
        payment('2026-12-01', 'lek', 'Lekki Store', 100),
        payment('2026-12-02', 'lek', 'Lekki Store', 200),
      ]),
    )!;

    expect(split.sheets.map((s) => s.sheetName)).toEqual(['Lekki Store']);
    expect(split.csvRows.map((r) => r.date)).toEqual([
      '2026-12-01',
      '2026-12-02',
      'Total: Lekki Store',
    ]);
    expect(split.csvRows[2].amount).toBe(300);
  });

  it('keeps the plain export for a merchant with no locations', () => {
    expect(
      splitByLocation(report([payment('2026-12-01', '', '—', 100)])),
    ).toBeNull();
  });
});
