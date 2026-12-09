import { CompanySettingsService } from '../company-settings.service';

/**
 * Whether a company takes bookings comes from its stores. The copy on
 * company_subscriptions only answers for a company with no store yet,
 * where it carries the use case picked at signup.
 */
describe('CompanySettingsService.takesBookings', () => {
  const make = (row: { hasStore: boolean; anyBookings: boolean }) => {
    const db = {
      select: () => ({
        from: () => ({
          where: () => ({ execute: async () => [row] }),
        }),
      }),
    };
    const svc = Object.create(
      CompanySettingsService.prototype,
    ) as CompanySettingsService;
    Object.assign(svc, { db });
    return svc;
  };

  it('is off when no store takes bookings, whatever the company copy says', async () => {
    // A store switched off with the copy left on: the checklist asked for
    // services at a company with none.
    const svc = make({ hasStore: true, anyBookings: false });

    await expect(svc.takesBookings('co-1', true)).resolves.toBe(false);
  });

  it('is on when any store takes bookings', async () => {
    const svc = make({ hasStore: true, anyBookings: true });

    await expect(svc.takesBookings('co-1', null)).resolves.toBe(true);
  });

  it('follows the signup flag before the company has a store', async () => {
    const svc = make({ hasStore: false, anyBookings: false });

    await expect(svc.takesBookings('co-1', true)).resolves.toBe(true);
    await expect(svc.takesBookings('co-1', null)).resolves.toBe(false);
  });
});
