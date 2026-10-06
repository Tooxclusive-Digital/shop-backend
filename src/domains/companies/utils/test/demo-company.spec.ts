import { isDemoCompany } from '../demo-company';

describe('isDemoCompany', () => {
  const dbReturning = (rows: unknown[]): any => ({
    select: () => ({
      from: () => ({ where: () => ({ execute: async () => rows }) }),
    }),
  });

  it('is true only for a company marked as the demo company', async () => {
    await expect(
      isDemoCompany(dbReturning([{ isDemo: true }]), 'c1'),
    ).resolves.toBe(true);
    await expect(
      isDemoCompany(dbReturning([{ isDemo: false }]), 'c1'),
    ).resolves.toBe(false);
    await expect(isDemoCompany(dbReturning([]), 'c1')).resolves.toBe(false);
  });
});
