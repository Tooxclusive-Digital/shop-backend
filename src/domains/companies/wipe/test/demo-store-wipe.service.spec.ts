jest.mock('../store-wipe', () => ({
  wipeStore: jest.fn(async () => ({
    tables: 60,
    rows: 900,
    files: 40,
    logins: ['laura@example.com'],
  })),
}));
import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { wipeStore } from '../store-wipe';
import { DemoStoreWipeService } from '../demo-store-wipe.service';

describe('DemoStoreWipeService.wipeDemoStore', () => {
  function serviceWith(store: unknown) {
    const db: any = {
      select: () => ({
        from: () => ({
          innerJoin: () => ({
            where: () => ({ execute: async () => (store ? [store] : []) }),
          }),
        }),
      }),
    };
    return new DemoStoreWipeService(db, {} as any, {} as any);
  }
  const demo = {
    id: 's1',
    slug: 'laura-beauty',
    companyId: 'c1',
    isDemo: true,
  };

  beforeEach(() => jest.clearAllMocks());

  it('wipes a store in the demo company when its slug is typed to confirm', async () => {
    await expect(
      serviceWith(demo).wipeDemoStore(
        's1',
        ' Laura-Beauty ',
        'support@salescenta.com',
      ),
    ).resolves.toMatchObject({
      slug: 'laura-beauty',
      logins: ['laura@example.com'],
    });
    expect(wipeStore).toHaveBeenCalledWith(expect.anything(), {
      id: 's1',
      companyId: 'c1',
    });
  });

  it("never wipes a real merchant's store", async () => {
    await expect(
      serviceWith({ ...demo, isDemo: false }).wipeDemoStore(
        's1',
        'laura-beauty',
        'support@salescenta.com',
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(wipeStore).not.toHaveBeenCalled();
  });

  it("refuses when the slug doesn't match", async () => {
    await expect(
      serviceWith(demo).wipeDemoStore(
        's1',
        'other-store',
        'support@salescenta.com',
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(wipeStore).not.toHaveBeenCalled();
  });

  it("404s a store that doesn't exist", async () => {
    await expect(
      serviceWith(null).wipeDemoStore('s1', 'x', 'support@salescenta.com'),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});
