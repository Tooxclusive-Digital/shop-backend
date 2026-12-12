import { ExportUtil } from 'src/infrastructure/exports/export.util';
import { InventoryReportService } from '../services/inventory-report.service';

/**
 * The valuation export, split by location: each location's lines, a
 * total under each, a total for all of them, and an Excel summary sheet
 * with a sheet per location.
 */
describe('InventoryReportService.exportValuation', () => {
  /**
   * A select chain that resolves to the rows wherever it's awaited. A raw
   * query (db.execute(sql), the stock in transit) finds nothing unless
   * given lines.
   */
  function dbReturning(rows: unknown[], inTransit: unknown[] = []) {
    const chain: any = {};
    for (const m of ['select', 'from', 'innerJoin', 'where', 'orderBy']) {
      chain[m] = () => chain;
    }
    chain.execute = async (query?: unknown) =>
      query ? { rows: inTransit } : rows;
    return chain;
  }

  const line = (
    location: string,
    locationId: string,
    product: string,
    available: number,
    price: string,
    cost: string | null = null,
  ) => ({
    product,
    variant: '',
    sku: '',
    locationId,
    location,
    available,
    unitPrice: price,
    unitCost: cost,
    currency: 'NGN',
  });

  const rows = [
    line(' Abuja Store', 'abj', 'Duvet', 2, '100000'),
    line('Lekki Store', 'lek', 'Duvet', 1, '100000'),
    line('Lekki Store', 'lek', 'Towel', 4, '25000'),
  ];

  function make(data = rows, inTransit: unknown[] = []) {
    const aws = { uploadFilePath: jest.fn(async () => 'https://file') };
    return {
      service: new InventoryReportService(
        dbReturning(data, inTransit),
        aws as any,
      ),
      aws,
    };
  }

  afterEach(() => jest.restoreAllMocks());

  it('runs the locations one after another in the CSV, a total under each and one for all', async () => {
    const csv = jest
      .spyOn(ExportUtil, 'exportToCSV')
      .mockReturnValue('/tmp/x.csv');
    await make().service.exportValuation('co', { format: 'csv' });

    const [written, cols] = csv.mock.calls[0];
    expect(cols.map((c) => c.title)).toEqual([
      'Product',
      'Variant',
      'SKU',
      'Location',
      'On Hand',
      'Selling Price',
      'Value at Selling Price',
    ]);
    const firstCol = (written as any[]).map((r) => r.product ?? '');
    expect(firstCol).toEqual([
      'Duvet',
      'Total: Abuja Store',
      '',
      'Duvet',
      'Towel',
      'Total: Lekki Store',
      '',
      'Total: All locations',
    ]);
    // A stray space in a location's name is gone.
    expect((written as any[])[0].location).toBe('Abuja Store');
    const lekkiTotal = (written as any[])[5];
    expect(lekkiTotal.on_hand).toBe('5');
    expect(lekkiTotal.total_value).toContain('200,000');
    const allTotal = (written as any[])[7];
    expect(allTotal.on_hand).toBe('7');
    expect(allTotal.total_value).toContain('400,000');
  });

  it('gives Excel a Summary sheet and a sheet per location', async () => {
    const excel = jest
      .spyOn(ExportUtil, 'exportToExcelMultipleSheets')
      .mockResolvedValue('/tmp/x.xlsx');
    await make().service.exportValuation('co', { format: 'excel' });

    const sheets = excel.mock.calls[0][0];
    expect(sheets.map((s) => s.sheetName)).toEqual([
      'Summary',
      'Abuja Store',
      'Lekki Store',
    ]);
    expect(sheets[0].rows).toEqual([
      expect.objectContaining({
        location: 'Abuja Store',
        units: 2,
        value: 200000,
      }),
      expect.objectContaining({
        location: 'Lekki Store',
        units: 5,
        value: 200000,
      }),
      expect.objectContaining({
        location: 'All locations',
        units: 7,
        value: 400000,
      }),
    ]);
  });

  it('keeps sheet names Excel accepts, with no two the same', async () => {
    const excel = jest
      .spyOn(ExportUtil, 'exportToExcelMultipleSheets')
      .mockResolvedValue('/tmp/x.xlsx');
    await make([
      line('Warehouse', 'w1', 'Duvet', 1, '1000'),
      line('warehouse', 'w2', 'Duvet', 1, '1000'),
      line(
        'Ikeja: Mall / Store [Main] with a very long name',
        'w3',
        'Duvet',
        1,
        '1000',
      ),
    ]).service.exportValuation('co', { format: 'excel' });

    const names = excel.mock.calls[0][0].map((s) => s.sheetName);
    expect(names[0]).toBe('Summary');
    expect(new Set(names.map((n) => n.toLowerCase())).size).toBe(names.length);
    for (const n of names) {
      expect(n.length).toBeLessThanOrEqual(31);
      expect(n).not.toMatch(/[:\\/?*[\]]/);
    }
  });

  it('adds cost columns once a line has a cost price', async () => {
    const csv = jest
      .spyOn(ExportUtil, 'exportToCSV')
      .mockReturnValue('/tmp/x.csv');
    await make([
      line('Lekki Store', 'lek', 'Duvet', 2, '100000', '60000'),
      line('Lekki Store', 'lek', 'Towel', 1, '25000'),
    ]).service.exportValuation('co', { format: 'csv' });

    const [written, cols] = csv.mock.calls[0];
    expect(cols.map((c) => c.title)).toContain('Value at Cost');
    const total = (written as any[])[(written as any[]).length - 1];
    // One location: no all-locations total, and the line without a cost
    // is said, not counted as free.
    expect(total.product).toBe(
      'Total: Lekki Store (1 line with no cost price)',
    );
    expect(total.cost_value).toContain('120,000');
  });

  it('says so when there is no stock on hand to value', async () => {
    await expect(
      make([]).service.exportValuation('co', { format: 'csv' }),
    ).rejects.toThrow('No stock on hand to value');
  });
  it('values stock in transit as its own section, in the total for all', async () => {
    const csv = jest
      .spyOn(ExportUtil, 'exportToCSV')
      .mockReturnValue('/tmp/x.csv');
    await make(rows, [
      {
        transfer_id: 't1',
        reference: 'TRF-1',
        from_location: 'Lekki Store',
        to_location: 'Abuja Store',
        dispatched_at: null,
        product: 'Towel',
        variant: '',
        sku: '',
        sent: 3,
        received: 1,
        damaged: 0,
        outstanding: 2,
        unit_price: '25000',
        unit_cost: null,
      },
    ]).service.exportValuation('co', { format: 'csv' });

    const written = csv.mock.calls[0][0] as any[];
    expect(written.map((r) => r.product ?? '')).toEqual([
      'Duvet',
      'Total: Abuja Store',
      '',
      'Duvet',
      'Towel',
      'Total: Lekki Store',
      '',
      'Towel',
      'Total: In transit',
      '',
      'Total: All locations',
    ]);
    expect(written[7].location).toBe('In transit: Lekki Store → Abuja Store');
    expect(written[7].on_hand).toBe('2');
    // 2 + 1 + 4 on hand, and 2 on the road.
    expect(written[written.length - 1].on_hand).toBe('9');
  });

  it('leaves stock in transit out when one location is asked for', async () => {
    const csv = jest
      .spyOn(ExportUtil, 'exportToCSV')
      .mockReturnValue('/tmp/x.csv');
    await make(rows.slice(1), [
      {
        transfer_id: 't1',
        reference: 'TRF-1',
        from_location: 'Lekki Store',
        to_location: 'Abuja Store',
        dispatched_at: null,
        product: 'Towel',
        variant: '',
        sku: '',
        sent: 3,
        received: 1,
        damaged: 0,
        outstanding: 2,
        unit_price: '25000',
        unit_cost: null,
      },
    ]).service.exportValuation('co', { format: 'csv', locationId: 'lek' });

    const written = csv.mock.calls[0][0] as any[];
    expect(written.map((r) => r.product ?? '')).toEqual([
      'Duvet',
      'Towel',
      'Total: Lekki Store',
    ]);
  });
});
