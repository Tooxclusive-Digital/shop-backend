import { BadRequestException } from '@nestjs/common';
import { WalletPayoutsService } from '../wallet-payouts.service';

// A drizzle query chain whose execute() answers from a queue, in call order.
function queryChain(answers: unknown[][] = []) {
  const q: any = { answers };
  for (const m of [
    'select',
    'from',
    'where',
    'for',
    'orderBy',
    'limit',
    'innerJoin',
    'leftJoin',
    'groupBy',
    'update',
    'set',
    'insert',
    'values',
    'returning',
  ]) {
    q[m] = jest.fn(() => q);
  }
  q.execute = jest.fn(async () => q.answers.shift() ?? []);
  return q;
}

const PAYOUT_ID = '01a100aa-0aba-7744-aaf8-d7d55cac541b';
const REFERENCE = `wallet-payout-${PAYOUT_ID}`;

const payout = (overrides: Record<string, any> = {}) => ({
  id: PAYOUT_ID,
  companyId: 'company-1',
  provider: 'wallet',
  status: 'pending_approval',
  currency: 'NGN',
  paidOutMinor: 16_830_000,
  itemCount: 1,
  transferReference: REFERENCE,
  ...overrides,
});

const payoutAccount = {
  accountName: 'Mosun Stores',
  accountNumber: '0123456789',
  bankCode: '058',
  currency: 'NGN',
};

describe('WalletPayoutsService', () => {
  let db: any;
  let tx: any;
  let transfers: {
    createRecipient: jest.Mock;
    initiateTransfer: jest.Mock;
    verifyTransfer: jest.Mock;
    getNgnBalanceMinor: jest.Mock;
  };
  let notifications: { create: jest.Mock };
  let service: WalletPayoutsService;

  beforeEach(() => {
    tx = queryChain();
    db = queryChain();
    db.transaction = jest.fn(async (cb: (t: any) => unknown) => cb(tx));
    transfers = {
      createRecipient: jest.fn().mockResolvedValue('RCP_1'),
      initiateTransfer: jest.fn().mockResolvedValue({
        transferCode: 'TRF_1',
        status: 'success',
        feeMinor: 5_000,
        reason: null,
      }),
      verifyTransfer: jest.fn().mockResolvedValue(null),
      getNgnBalanceMinor: jest.fn(),
    };
    notifications = { create: jest.fn().mockResolvedValue({}) };
    service = new WalletPayoutsService(
      db,
      transfers as any,
      notifications as any,
    );
  });

  describe('approve', () => {
    it('sends the transfer from our balance and, once Paystack confirms, marks the entries paid', async () => {
      tx.answers.push(
        [payout()], // locked payout
        [payout({ status: 'processing' })], // claimed
        [payout({ status: 'processing' })], // apply: locked again
        [], // entries -> paid
        [payout({ status: 'success' })],
      );
      db.answers.push([payoutAccount], [], []);

      const result = await service.approve(PAYOUT_ID, 'ops@salescenta.com');

      expect(tx.set).toHaveBeenCalledWith(
        expect.objectContaining({
          status: 'processing',
          approvedBy: 'ops@salescenta.com',
        }),
      );
      expect(transfers.createRecipient).toHaveBeenCalledWith({
        name: 'Mosun Stores',
        accountNumber: '0123456789',
        bankCode: '058',
        currency: 'NGN',
      });
      expect(transfers.initiateTransfer).toHaveBeenCalledWith({
        amountMinor: 16_830_000,
        recipientCode: 'RCP_1',
        reference: REFERENCE,
        reason: 'SalesCenta payout',
      });
      expect(tx.set).toHaveBeenCalledWith(
        expect.objectContaining({ status: 'paid' }),
      );
      expect(tx.set).toHaveBeenCalledWith(
        expect.objectContaining({ status: 'success', paystackFeeMinor: 5_000 }),
      );
      expect(result.status).toBe('success');
      expect(notifications.create).toHaveBeenCalledWith(
        expect.objectContaining({
          companyId: 'company-1',
          title: 'SalesCenta paid you',
        }),
      );
    });

    it('leaves it waiting for approval, with the reason, when Paystack refuses', async () => {
      tx.answers.push([payout()], [payout({ status: 'processing' })]);
      db.answers.push([payoutAccount], [], []);
      transfers.initiateTransfer.mockRejectedValue(
        new BadRequestException(
          "Paystack couldn't send the transfer: Your balance is not enough",
        ),
      );

      await expect(
        service.approve(PAYOUT_ID, 'ops@salescenta.com'),
      ).rejects.toThrow('balance is not enough');

      expect(transfers.verifyTransfer).toHaveBeenCalledWith(REFERENCE);
      expect(db.set).toHaveBeenCalledWith(
        expect.objectContaining({
          status: 'pending_approval',
          failureReason: expect.stringContaining('balance is not enough'),
        }),
      );
    });

    it("doesn't send a payout twice", async () => {
      tx.answers.push([payout({ status: 'processing' })]);

      const result = await service.approve(PAYOUT_ID, 'ops@salescenta.com');

      expect(result.status).toBe('processing');
      expect(transfers.initiateTransfer).not.toHaveBeenCalled();
    });

    it('stops at an OTP request and says how to fix it', async () => {
      tx.answers.push([payout()], [payout({ status: 'processing' })]);
      db.answers.push([payoutAccount], [], []);
      transfers.initiateTransfer.mockResolvedValue({
        transferCode: 'TRF_1',
        status: 'otp',
        feeMinor: null,
        reason: null,
      });

      await expect(
        service.approve(PAYOUT_ID, 'ops@salescenta.com'),
      ).rejects.toThrow('OTP');
      expect(db.set).toHaveBeenCalledWith(
        expect.objectContaining({ status: 'pending_approval' }),
      );
    });
  });

  describe('handleTransferEvent', () => {
    it('releases the entries back to available when the transfer fails', async () => {
      transfers.verifyTransfer.mockResolvedValue({
        transferCode: 'TRF_1',
        status: 'failed',
        feeMinor: null,
        reason: 'Account closed',
      });
      db.answers.push([{ id: PAYOUT_ID }]);
      tx.answers.push(
        [payout({ status: 'processing' })],
        [], // entries released
        [payout({ status: 'failed' })],
      );

      await service.handleTransferEvent('transfer.failed', {
        reference: REFERENCE,
      });

      // Settled on what our own Paystack account says, not the event.
      expect(transfers.verifyTransfer).toHaveBeenCalledWith(REFERENCE);

      expect(tx.set).toHaveBeenCalledWith(
        expect.objectContaining({ payoutId: null }),
      );
      expect(tx.set).toHaveBeenCalledWith(
        expect.objectContaining({
          status: 'failed',
          failureReason: 'Account closed',
        }),
      );
      expect(notifications.create).not.toHaveBeenCalled();
    });

    it("ignores a transfer that isn't a wallet payout", async () => {
      await service.handleTransferEvent('transfer.success', {
        reference: 'some-other-transfer-1234',
      });
      expect(db.select).not.toHaveBeenCalled();
    });

    it("doesn't trust an event for a transfer our account doesn't have", async () => {
      transfers.verifyTransfer.mockResolvedValue(null);
      db.answers.push([{ id: PAYOUT_ID }]);

      await service.handleTransferEvent('transfer.success', {
        reference: REFERENCE,
        status: 'success',
      });

      expect(db.transaction).not.toHaveBeenCalled();
      expect(notifications.create).not.toHaveBeenCalled();
    });

    it('settles a payout only once', async () => {
      transfers.verifyTransfer.mockResolvedValue({
        transferCode: 'TRF_1',
        status: 'success',
        feeMinor: 5_000,
        reason: null,
      });
      db.answers.push([{ id: PAYOUT_ID }]);
      tx.answers.push([payout({ status: 'success' })]);

      await service.handleTransferEvent('transfer.success', {
        reference: REFERENCE,
      });

      expect(tx.update).not.toHaveBeenCalled();
      expect(notifications.create).not.toHaveBeenCalled();
    });
  });
});
