import { randomBytes } from 'node:crypto';
import {
  InstagramChannelsService,
  sealToken,
} from '../instagram-channels.service';

function setup(marked: boolean) {
  const q: any = {};
  for (const m of ['set', 'where']) q[m] = jest.fn(() => q);
  q.returning = jest.fn(async () => (marked ? [{ id: 'ch1' }] : []));
  const notifications = { create: jest.fn(async () => ({})) };
  const service = new InstagramChannelsService(
    { update: () => q } as never,
    notifications as never,
  );
  return { service, notifications, q };
}

const channel: any = {
  id: 'ch1',
  companyId: 'c1',
  storeId: 's1',
  externalAccountId: '1784',
  username: 'ivorylane',
};

describe('InstagramChannelsService', () => {
  beforeEach(() => {
    process.env.MESSAGING_TOKEN_KEY = randomBytes(32).toString('base64');
  });

  it("reads back the account's token", () => {
    const { service } = setup(true);
    const tokenEnc = sealToken('tok', '1784');
    expect(service.token({ ...channel, tokenEnc })).toBe('tok');
    // Sealed for another account, or with another server's key.
    expect(() =>
      service.token({ ...channel, tokenEnc, externalAccountId: '9' }),
    ).toThrow();
    process.env.MESSAGING_TOKEN_KEY = randomBytes(32).toString('base64');
    expect(() => service.token({ ...channel, tokenEnc })).toThrow();
  });

  it('tells whoever can connect it again, once', async () => {
    const first = setup(true);
    await first.service.needsReconnect({ ...channel, tokenEnc: 'x' });
    expect(first.q.set).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'needs_reconnect' }),
    );
    expect(first.notifications.create).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: 'c1',
        storeId: 's1',
        userId: null,
        type: 'instagram_disconnected',
        body: expect.stringContaining('@ivorylane'),
      }),
    );

    const again = setup(false);
    await again.service.needsReconnect({ ...channel, tokenEnc: 'x' });
    expect(again.notifications.create).not.toHaveBeenCalled();
  });
});
