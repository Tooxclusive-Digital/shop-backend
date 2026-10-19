import { ForbiddenException } from '@nestjs/common';
import { ReportsController } from 'src/channels/admin/reports/reports.controller';
import {
  canRunReport,
  REPORT_GROUP_PERMISSION,
  REPORT_REGISTRY,
  reportsFor,
} from '../report-registry';

const finance = REPORT_REGISTRY.find(
  (r) => REPORT_GROUP_PERMISSION[r.group] === 'reports.finance',
)!;
const inventory = REPORT_REGISTRY.find((r) => r.key === 'transfer_summary')!;

const user = (permissions: string[]) =>
  ({ companyId: 'company-1', permissions }) as any;

describe('report permissions', () => {
  it('reports.read opens every report', () => {
    expect(reportsFor(['reports.read'])).toHaveLength(REPORT_REGISTRY.length);
  });

  it('reports.inventory opens only stock and catalogue reports', () => {
    const groups = new Set(
      reportsFor(['reports.inventory']).map((r) => r.group),
    );
    expect([...groups].sort()).toEqual(['catalog', 'inventory']);
    expect(canRunReport(['reports.inventory'], finance)).toBe(false);
  });

  it('reports.finance opens only the money side', () => {
    const groups = new Set(reportsFor(['reports.finance']).map((r) => r.group));
    expect(groups.has('inventory')).toBe(false);
    expect(groups.has('catalog')).toBe(false);
    expect(groups.has('sales')).toBe(true);
    expect(canRunReport(['reports.finance'], inventory)).toBe(false);
  });

  it('no report permission opens nothing', () => {
    expect(reportsFor(['orders.read'])).toEqual([]);
  });
});

describe('ReportsController access', () => {
  const runner = {
    data: jest.fn().mockResolvedValue({ rows: [] }),
    run: jest.fn().mockResolvedValue({ url: 'x' }),
  };
  const controller = new ReportsController(runner as any);

  beforeEach(() => jest.clearAllMocks());

  it('lists only the reports the person may run', () => {
    const { reports } = controller.list(user(['reports.inventory']));
    expect(reports.every((r) => r.group !== 'sales')).toBe(true);
    expect(reports.map((r) => r.key)).toContain('transfer_summary');
  });

  it('refuses the list to someone with no report permission', () => {
    expect(() => controller.list(user(['orders.read']))).toThrow(
      ForbiddenException,
    );
  });

  it("refuses a report outside the person's side of the catalogue", async () => {
    await expect(
      controller.data(user(['reports.inventory']), finance.key, {} as any),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      controller.run(user(['reports.inventory']), {
        reportKey: finance.key,
      } as any),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(runner.data).not.toHaveBeenCalled();
    expect(runner.run).not.toHaveBeenCalled();
  });

  it('runs a report on their side', async () => {
    await controller.data(
      user(['reports.inventory']),
      inventory.key,
      {} as any,
    );
    await controller.exportReport(
      user(['reports.read']),
      finance.key,
      {} as any,
    );
    expect(runner.data).toHaveBeenCalledTimes(1);
    expect(runner.run).toHaveBeenCalledTimes(1);
  });
});
