import { DemoResetService } from '../seed/demo-reset.service';
import { wipeCompany } from 'src/domains/companies/wipe/company-wipe';

jest.mock('src/domains/companies/wipe/company-wipe', () => ({
  wipeCompany: jest.fn().mockResolvedValue({ tables: 1, rows: 1, files: 0 }),
}));

/**
 * The reset deletes a whole company, so what it may delete is the part
 * worth pinning down: only companies flagged public_demo, and never a
 * company the demo login turns up in without that flag.
 */
describe('DemoResetService', () => {
  const wipe = wipeCompany as jest.Mock;

  function setup(opts: {
    lock?: boolean;
    owner?: { companyId: string; publicDemo: boolean };
    flagged?: string[];
  }) {
    const chain = (result: unknown) => {
      const c: Record<string, unknown> = {};
      for (const m of ['from', 'innerJoin', 'where', 'limit']) {
        c[m] = () => c;
      }
      c.execute = () => Promise.resolve(result);
      return c;
    };
    const selects = [
      opts.owner ? [opts.owner] : [],
      (opts.flagged ?? []).map((id) => ({ id })),
    ];
    const db = {
      select: jest.fn(() => chain(selects.shift())),
      transaction: (fn: (tx: unknown) => unknown) =>
        fn({
          execute: () => Promise.resolve({ rows: [{ ok: opts.lock ?? true }] }),
        }),
    };
    const policy = { forget: jest.fn() };
    const seed = {
      build: jest.fn().mockResolvedValue({ companyId: 'new', products: 42 }),
    };
    const service = new DemoResetService(
      db as never,
      {} as never,
      {} as never,
      policy as never,
      seed as never,
    );
    return { service, seed, policy };
  }

  beforeEach(() => wipe.mockClear());

  it('wipes the flagged demo companies, then builds a new one', async () => {
    const { service, seed, policy } = setup({
      owner: { companyId: 'old', publicDemo: true },
      flagged: ['old'],
    });
    const r = await service.reset();
    expect(wipe).toHaveBeenCalledTimes(1);
    expect(wipe.mock.calls[0][1]).toBe('old');
    expect(seed.build).toHaveBeenCalled();
    expect(policy.forget).toHaveBeenCalled();
    expect(r).toMatchObject({ status: 'rebuilt', companyId: 'new' });
  });

  it('builds from nothing on the first run', async () => {
    const { service, seed } = setup({});
    await service.reset();
    expect(wipe).not.toHaveBeenCalled();
    expect(seed.build).toHaveBeenCalled();
  });

  it("stops if the demo login belongs to a company that isn't the demo", async () => {
    const { service, seed } = setup({
      owner: { companyId: 'real-merchant', publicDemo: false },
      flagged: [],
    });
    await expect(service.reset()).rejects.toThrow(/Not touching it/);
    expect(wipe).not.toHaveBeenCalled();
    expect(seed.build).not.toHaveBeenCalled();
  });

  it('does nothing while another rebuild holds the lock', async () => {
    const { service, seed } = setup({ lock: false });
    await expect(service.reset()).resolves.toEqual({ status: 'busy' });
    expect(wipe).not.toHaveBeenCalled();
    expect(seed.build).not.toHaveBeenCalled();
  });
});
