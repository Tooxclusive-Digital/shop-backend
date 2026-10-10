import { ConflictException } from '@nestjs/common';
import { CompanySettingsService } from '../company-settings.service';

/**
 * Bookings can be turned on by the merchant from the Plugins screen. Off
 * is refused while customers have appointments still to come, so turning
 * it off can never hide a booking someone is about to turn up for.
 */

const COMPANY = 'company-1';

function makeService(opts: { enabled?: boolean; upcoming?: number }) {
  const set = jest.fn(() => ({
    where: jest.fn(() => ({ execute: jest.fn().mockResolvedValue(undefined) })),
  }));
  const db = {
    query: {
      companySubscriptions: {
        findFirst: jest
          .fn()
          .mockResolvedValue({ bookingsEnabled: opts.enabled ?? false }),
      },
    },
    select: jest.fn(() => ({
      from: () => ({
        where: () => ({
          execute: jest.fn().mockResolvedValue([{ count: opts.upcoming ?? 0 }]),
        }),
      }),
    })),
    update: jest.fn(() => ({ set })),
  };
  const cache = { bumpCompanyVersion: jest.fn().mockResolvedValue(1) };

  const service = Object.create(
    CompanySettingsService.prototype,
  ) as CompanySettingsService;
  (service as unknown as { db: unknown }).db = db;
  (service as unknown as { cache: unknown }).cache = cache;

  return { service, db, set, cache };
}

describe('bookings switch', () => {
  it('turns bookings on and refreshes the cached subscription the nav reads', async () => {
    const { service, set, cache } = makeService({ enabled: false });

    await service.setBookingsEnabled(COMPANY, true);

    expect(set).toHaveBeenCalledWith(
      expect.objectContaining({ bookingsEnabled: true }),
    );
    expect(cache.bumpCompanyVersion).toHaveBeenCalledWith(COMPANY);
  });

  it('refuses to turn bookings off while appointments are still to come', async () => {
    const { service, db } = makeService({ enabled: true, upcoming: 2 });

    await expect(service.setBookingsEnabled(COMPANY, false)).rejects.toThrow(
      ConflictException,
    );
    expect(db.update).not.toHaveBeenCalled();
  });

  it('turns bookings off when nothing is booked ahead', async () => {
    const { service, set } = makeService({ enabled: true, upcoming: 0 });

    await service.setBookingsEnabled(COMPANY, false);

    expect(set).toHaveBeenCalledWith(
      expect.objectContaining({ bookingsEnabled: false }),
    );
  });

  it('reports the switch as locked, with the reason, while appointments are upcoming', async () => {
    const { service } = makeService({ enabled: true, upcoming: 1 });

    const row = await service.getBookingsSwitch(COMPANY);

    expect(row).toMatchObject({
      key: 'bookings',
      enabled: true,
      canDisable: false,
      inUseCount: 1,
    });
    expect(row.inUseReason).toContain('1 upcoming appointment.');
  });

  it("doesn't count appointments when bookings are off", async () => {
    const { service, db } = makeService({ enabled: false });

    const row = await service.getBookingsSwitch(COMPANY);

    expect(row).toMatchObject({ enabled: false, canDisable: true });
    expect(db.select).not.toHaveBeenCalled();
  });
});
