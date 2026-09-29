/// <reference types="jest" />
import { CheckoutService } from '../checkout.service';

const HOUR = 60 * 60 * 1000;

// stockHoldExpiresAt only touches paymentMethods, so it's called on a bare
// stand-in rather than a fully wired CheckoutService.
function holdFor(
  paymentMethodType: string,
  bankTransferConfig?: Record<string, unknown>,
) {
  const self = {
    paymentMethods: {
      listStoreMethods: jest
        .fn()
        .mockResolvedValue(
          bankTransferConfig === undefined
            ? []
            : [{ method: 'bank_transfer', config: bankTransferConfig }],
        ),
    },
  };
  return (CheckoutService.prototype as any).stockHoldExpiresAt.call(
    self,
    'c1',
    's1',
    paymentMethodType,
  ) as Promise<Date | null>;
}

describe('CheckoutService.stockHoldExpiresAt', () => {
  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date('2026-09-29T10:00:00Z'));
  });
  afterEach(() => jest.useRealTimers());

  const inHours = (d: Date | null) =>
    d ? (d.getTime() - Date.now()) / HOUR : null;

  it('holds card payments for 60 minutes', async () => {
    expect(inHours(await holdFor('gateway'))).toBe(1);
  });

  it('holds WhatsApp orders for 48 hours', async () => {
    expect(inHours(await holdFor('whatsapp'))).toBe(48);
  });

  it('holds bank transfers for 48 hours by default', async () => {
    expect(inHours(await holdFor('bank_transfer', {}))).toBe(48);
    expect(inHours(await holdFor('bank_transfer'))).toBe(48);
  });

  it("uses the store's bank-transfer setting", async () => {
    expect(inHours(await holdFor('bank_transfer', { holdHours: 72 }))).toBe(72);
  });

  it('has no deadline when the store turned it off', async () => {
    expect(await holdFor('bank_transfer', { holdHours: 0 })).toBeNull();
  });

  it('has no deadline for cash on delivery', async () => {
    expect(await holdFor('cash')).toBeNull();
  });
});
