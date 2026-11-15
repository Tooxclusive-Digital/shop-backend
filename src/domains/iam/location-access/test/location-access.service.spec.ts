import { ForbiddenException } from '@nestjs/common';
import { runWithAppVersion } from 'src/infrastructure/app-version/app-version';
import { ALL_LOCATIONS_PERMISSION } from 'src/domains/auth/services/user-locations.service';
import { LocationAccessService } from '../location-access.service';

/** A db whose user_locations lookup finds `rows`. */
function fakeDb(rows: { locationId: string }[]) {
  const chain = {
    select: jest.fn(() => chain),
    from: jest.fn(() => chain),
    where: jest.fn(() => chain),
    execute: jest.fn(async () => rows),
  };
  return chain;
}

const CHROME = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)';
const APP = 'okhttp/4.12.0';
const cashier = { id: 'user-1', permissions: ['orders.create'] };

describe('LocationAccessService.assertCanActAt', () => {
  it("refuses the admin at a location that isn't theirs", async () => {
    const service = new LocationAccessService(fakeDb([]) as any);
    await expect(
      service.assertCanActAt(cashier, CHROME, 'loc-2'),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('passes at their own locations', async () => {
    const service = new LocationAccessService(
      fakeDb([{ locationId: 'loc-1' }]) as any,
    );
    await expect(
      service.assertCanActAt(cashier, CHROME, 'loc-1', null),
    ).resolves.toBeUndefined();
  });

  it('passes for locations.all without looking', async () => {
    const db = fakeDb([]);
    const service = new LocationAccessService(db as any);
    await service.assertCanActAt(
      { id: 'owner', permissions: [ALL_LOCATIONS_PERMISSION] },
      CHROME,
      'loc-2',
    );
    expect(db.select).not.toHaveBeenCalled();
  });

  it('leaves an app that sends no version (1.1.1, the POS app) alone', async () => {
    const db = fakeDb([]);
    const service = new LocationAccessService(db as any);
    await expect(
      service.assertCanActAt(cashier, APP, 'loc-2'),
    ).resolves.toBeUndefined();
    expect(db.select).not.toHaveBeenCalled();
  });

  it('checks the app from 2.0.0 as it checks the admin', async () => {
    const service = new LocationAccessService(fakeDb([]) as any);
    await expect(
      runWithAppVersion('2.0.0', () =>
        service.assertCanActAt(cashier, APP, 'loc-2'),
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});
