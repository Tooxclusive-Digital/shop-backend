jest.mock('../store-wipe', () => ({
  wipeStore: jest.fn(async () => ({
    tables: 60,
    rows: 900,
    files: 40,
    logins: ['laura@example.com'],
  })),
  storeOnlyLogins: jest.fn(async () => [
    { id: 'u9', email: 'laura@example.com' },
  ]),
}));
import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { storeOnlyLogins, wipeStore } from '../store-wipe';
import { DemoStoresService } from '../demo-stores.service';

describe('DemoStoresService.wipeDemoStore', () => {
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
    return new DemoStoresService(db, {} as any, {} as any);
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

describe('DemoStoresService.listDemoStores', () => {
  it("lists the demo company's stores with the logins a wipe would delete", async () => {
    const row = {
      id: 's1',
      name: 'Laura Beauty',
      slug: 'laura-beauty',
      companyId: 'c1',
      companyName: 'SalesCenta Demo',
      domain: 'laura.salescenta.com',
      products: 24,
      orders: 3,
      createdAt: '2026-10-06T10:00:00.000Z',
      deletedAt: null,
    };
    const db: any = { execute: jest.fn(async () => ({ rows: [row] })) };
    const service = new DemoStoresService(db, {} as any, {} as any);

    const [store] = await service.listDemoStores();

    expect(store).toEqual({
      id: 's1',
      name: 'Laura Beauty',
      slug: 'laura-beauty',
      companyName: 'SalesCenta Demo',
      domain: 'laura.salescenta.com',
      products: 24,
      orders: 3,
      createdAt: '2026-10-06T10:00:00.000Z',
      deletedAt: null,
      logins: ['laura@example.com'],
    });
    expect(storeOnlyLogins).toHaveBeenCalledWith(db, 'c1', 's1');
  });
});
