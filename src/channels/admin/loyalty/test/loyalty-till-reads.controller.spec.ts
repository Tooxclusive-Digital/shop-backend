import { ForbiddenException } from '@nestjs/common';
import { LoyaltyController } from '../loyalty.controller';
import type { User } from 'src/domains/iam/types/user.type';

/**
 * The two reads the POS makes at the till: anyone who can use the till
 * (orders.read) or with loyalty.read. Staff were refused before
 * (2026-11-18).
 */
describe('LoyaltyController till reads', () => {
  const loyalty = {
    getSettings: jest.fn().mockResolvedValue({ enabled: true }),
    getBalance: jest.fn().mockResolvedValue({ balancePoints: 120 }),
  };
  const controller = new LoyaltyController(loyalty as any, {} as never);
  const person = (permissions: string[]) =>
    ({ id: 'u1', companyId: 'c1', permissions }) as unknown as User;

  beforeEach(() => jest.clearAllMocks());

  it('lets a cashier with orders.read read the settings and a balance', async () => {
    const cashier = person(['orders.read', 'orders.create']);
    await expect(controller.getSettings(cashier)).resolves.toEqual({
      enabled: true,
    });
    await expect(controller.getBalance(cashier, 'cust-1')).resolves.toEqual({
      balancePoints: 120,
    });
    expect(loyalty.getBalance).toHaveBeenCalledWith('c1', 'cust-1');
  });

  it('still lets loyalty.read in', async () => {
    await expect(
      controller.getSettings(person(['loyalty.read'])),
    ).resolves.toEqual({ enabled: true });
  });

  it('refuses someone with neither', () => {
    expect(() => controller.getSettings(person(['blog.posts.read']))).toThrow(
      ForbiddenException,
    );
    expect(() => controller.getBalance(person([]), 'cust-1')).toThrow(
      ForbiddenException,
    );
    expect(loyalty.getSettings).not.toHaveBeenCalled();
  });
});
