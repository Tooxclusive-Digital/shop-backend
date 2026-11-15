import { BadRequestException } from '@nestjs/common';
import { PgDialect } from 'drizzle-orm/pg-core';
import { PasswordResetService } from '../password-reset.service';

/**
 * The invite step's "choose your password": only an invitation token may
 * set a password, and only the invited person's in the inviting company.
 */
describe('PasswordResetService.invitationPasswordReset', () => {
  const dialect = new PgDialect();

  function setup(
    payload: unknown,
    updatedRows: { id: string }[] = [{ id: 'u1' }],
  ) {
    const wheres: string[] = [];
    const update = jest.fn(() => ({
      set: () => ({
        where: (cond: any) => {
          wheres.push(dialect.sqlToQuery(cond).sql);
          return {
            returning: () => ({ execute: async () => updatedRows }),
          };
        },
      }),
    }));
    const jwt = {
      verifyAsync: jest.fn(async () => {
        if (payload instanceof Error) throw payload;
        return payload;
      }),
    };
    const service = new PasswordResetService(
      { update } as any,
      {} as any,
      {} as any,
      jwt as any,
      {} as any,
    );
    return { service, update, wheres };
  }

  const invite = {
    purpose: 'invite',
    email: 'ada@example.com',
    name: 'Ada',
    companyId: 'c1',
    companyRoleId: 'r1',
  };

  it("sets the invited person's password, in the inviting company only", async () => {
    const { service, update, wheres } = setup(invite);
    await expect(
      service.invitationPasswordReset('t', 'NewPass123!'),
    ).resolves.toEqual({ message: 'Password reset successful' });
    expect(update).toHaveBeenCalledTimes(1);
    expect(wheres[0]).toMatch(/"email" = \$1 and .*"company_id" = \$2/);
  });

  it('refuses a storefront shopper token made with a merchant email', async () => {
    const { service, update } = setup({
      sub: 'cust1',
      email: 'owner@shop.com',
      companyId: 'c9',
      type: 'customer',
    });
    await expect(
      service.invitationPasswordReset('t', 'Hacked123!'),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(update).not.toHaveBeenCalled();
  });

  it('refuses a staff login token', async () => {
    const { service, update } = setup({ sub: 'u1', email: 'owner@shop.com' });
    await expect(
      service.invitationPasswordReset('t', 'Hacked123!'),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(update).not.toHaveBeenCalled();
  });

  it('refuses an expired or forged token', async () => {
    const { service, update } = setup(new Error('jwt expired'));
    await expect(
      service.invitationPasswordReset('t', 'NewPass123!'),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(update).not.toHaveBeenCalled();
  });

  it("refuses when the invitee isn't in that company", async () => {
    const { service } = setup(invite, []);
    await expect(
      service.invitationPasswordReset('t', 'NewPass123!'),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
