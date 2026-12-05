import { BadRequestException } from '@nestjs/common';
import { CompanyBankAccountsService } from '../company-bank-accounts.service';

// A bank account's Paystack subaccount is how its payout history and any
// payment still settling to it are recognised as this company's.
describe('CompanyBankAccountsService.remove', () => {
  const account = (overrides: Record<string, any> = {}) => ({
    id: 'bank-1',
    storeId: 'store-1',
    label: 'Old GTB',
    bankName: 'GTBank',
    accountName: 'Shop Ltd',
    accountNumber: '0123456789',
    isPayoutAccount: false,
    paystackSubaccountCode: null,
    ...overrides,
  });

  const serviceFor = (row: ReturnType<typeof account>) => {
    const db: any = {
      delete: jest.fn(() => db),
      where: jest.fn(() => db),
      execute: jest.fn().mockResolvedValue([]),
    };
    const service = new CompanyBankAccountsService(db, {
      logAction: jest.fn(),
    } as any);
    jest.spyOn(service, 'findById').mockResolvedValue(row as any);
    jest
      .spyOn(service as any, 'ensureCheckoutAccount')
      .mockResolvedValue(undefined);
    return { service, db };
  };

  it('keeps the account that receives payouts today', async () => {
    const { service, db } = serviceFor(
      account({ isPayoutAccount: true, paystackSubaccountCode: 'ACCT_new' }),
    );

    await expect(service.remove('company-1', 'bank-1')).rejects.toThrow(
      'Stop payouts on it before removing it.',
    );
    expect(db.delete).not.toHaveBeenCalled();
  });

  it('keeps an account the merchant switched away from', async () => {
    const { service, db } = serviceFor(
      account({ paystackSubaccountCode: 'ACCT_old' }),
    );

    await expect(service.remove('company-1', 'bank-1')).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(service.remove('company-1', 'bank-1')).rejects.toThrow(
      'kept for your payout history',
    );
    expect(db.delete).not.toHaveBeenCalled();
  });

  it('removes an account that never took card payouts', async () => {
    const { service, db } = serviceFor(account());

    await expect(service.remove('company-1', 'bank-1')).resolves.toEqual({
      success: true,
    });
    expect(db.delete).toHaveBeenCalledTimes(1);
  });
});
