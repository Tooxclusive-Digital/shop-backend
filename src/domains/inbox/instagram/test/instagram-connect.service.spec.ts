import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { InstagramConnectService } from '../instagram-connect.service';
import { signState } from '../instagram-state';

const user: any = { id: 'u1', companyId: 'c1' };
const state = (over: object = {}) =>
  signState(
    { companyId: 'c1', storeId: 's1', userId: 'u1', ...over },
    'app-secret',
  );

/** Enough of drizzle: selects answer in turn, writes are kept. */
function fakeDb(selects: object[][]) {
  const writes: any[] = [];
  const answers = [...selects];
  const write = () => {
    const q: any = {
      set: (v: unknown) => (writes.push(v), q),
      values: (v: unknown) => (writes.push(v), q),
      where: () => q,
      returning: async () => [{ id: 'ch1', ...writes[writes.length - 1] }],
      then: (ok: any, fail: any) => Promise.resolve([]).then(ok, fail),
    };
    return q;
  };
  return {
    writes,
    select: () => {
      const q: any = { from: () => q, where: () => q };
      q.limit = async () => answers.shift() ?? [];
      return q;
    },
    insert: write,
    update: write,
  };
}

function setup(
  opts: {
    accounts?: Array<{ id: string; username: string | null }>;
    selects?: object[][];
    elsewhere?: object | null;
    subscribeFails?: boolean;
  } = {},
) {
  const db = fakeDb(opts.selects ?? [[{ id: 's1', name: 'Lekki' }], [], []]);
  const channels = {
    forStore: jest.fn(async () => null),
    byAccount: jest.fn(async () => opts.elsewhere ?? null),
    token: jest.fn(() => 'old-token'),
  };
  const graph = {
    exchangeCode: jest.fn(async () => ({
      token: 'merchant-token',
      expiresAt: null,
    })),
    accounts: jest.fn(
      async () => opts.accounts ?? [{ id: '1784', username: 'ivorylane' }],
    ),
    businessId: jest.fn(async () => 'biz1'),
    account: jest.fn(async () => ({
      username: 'ivorylane',
      name: 'Ivory Lane',
    })),
    subscribe: jest.fn(async () => {
      if (opts.subscribeFails) throw new Error('no');
    }),
    unsubscribe: jest.fn(async () => undefined),
  };
  const kept = new Map<string, unknown>();
  const cache = {
    set: jest.fn(async (k: string, v: unknown) => void kept.set(k, v)),
    get: jest.fn(async (k: string) => kept.get(k)),
    del: jest.fn(async (k: string) => void kept.delete(k)),
  };
  const audit = { logAction: jest.fn(async () => undefined) };
  const service = new InstagramConnectService(
    db as never,
    channels as never,
    graph as never,
    { copy: jest.fn() } as never,
    cache as never,
    audit as never,
  );
  return { service, db, channels, graph, cache, kept, audit };
}

describe('InstagramConnectService', () => {
  const before = { ...process.env };
  beforeEach(() => {
    Object.assign(process.env, {
      META_APP_ID: 'app1',
      META_APP_SECRET: 'app-secret',
      META_INSTAGRAM_CONFIG_ID: 'cfg1',
      META_INSTAGRAM_REDIRECT_URI: 'https://api.example.com/callback',
      MESSAGING_TOKEN_KEY: randomBytes(32).toString('base64'),
      INSTAGRAM_PILOT_COMPANIES: 'c0, c1',
    });
  });
  afterAll(() => {
    process.env = before;
  });

  it("sends the merchant to Meta's sign-in with our configuration", async () => {
    const { service } = setup();
    const url = new URL(await service.connectUrl(user, 's1'));
    expect(url.origin + url.pathname).toBe(
      'https://www.facebook.com/dialog/oauth',
    );
    expect(url.searchParams.get('client_id')).toBe('app1');
    expect(url.searchParams.get('config_id')).toBe('cfg1');
    expect(url.searchParams.get('redirect_uri')).toBe(
      'https://api.example.com/callback',
    );
    expect(url.searchParams.get('response_type')).toBe('code');
    expect(url.searchParams.get('override_default_response_type')).toBe('true');
    expect(url.searchParams.get('scope')).toBeNull();
    expect(url.toString()).not.toContain('app-secret');
  });

  it('only for companies on the list, until Meta approves us', async () => {
    const { service } = setup();
    const other = { id: 'u9', companyId: 'c9' } as any;
    await expect(service.connectUrl(other, 's1')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(await service.status('c9', 's1')).toEqual({
      available: false,
      account: null,
    });
    expect((await service.status('c1', 's1')).available).toBe(true);
    process.env.INSTAGRAM_PILOT_COMPANIES = '*';
    expect((await service.status('c9', 's1')).available).toBe(true);
    process.env.INSTAGRAM_PILOT_COMPANIES = '';
    expect((await service.status('c1', 's1')).available).toBe(false);
  });

  it('connects the one account shared, and keeps its token encrypted', async () => {
    const { service, db, graph, audit } = setup({
      selects: [[{ id: 's1', name: 'Lekki' }], [], []],
    });
    const result = await service.complete(user, {
      code: 'code1',
      state: state(),
    });
    expect(result).toMatchObject({
      status: 'connected',
      account: { username: 'ivorylane', status: 'connected' },
    });
    expect(graph.subscribe).toHaveBeenCalledWith('merchant-token', '1784');
    const saved = db.writes[0];
    expect(saved).toMatchObject({
      companyId: 'c1',
      storeId: 's1',
      externalAccountId: '1784',
      externalBusinessId: 'biz1',
      connectedByUserId: 'u1',
    });
    expect(JSON.stringify(saved)).not.toContain('merchant-token');
    expect(JSON.stringify(result)).not.toContain('token');
    expect(audit.logAction).toHaveBeenCalled();
  });

  it("won't finish a sign-in someone else started", async () => {
    for (const bad of [
      state({ userId: 'u2' }),
      state({ companyId: 'c2' }),
      'forged.state',
    ]) {
      const { service, graph } = setup();
      await expect(
        service.complete(user, { code: 'code1', state: bad }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(graph.exchangeCode).not.toHaveBeenCalled();
    }
  });

  it('asks which, when they shared several', async () => {
    const { service, kept, graph } = setup({
      accounts: [
        { id: '1784', username: 'ivorylane' },
        { id: '1785', username: 'ivorylane.kids' },
      ],
    });
    const result = await service.complete(user, {
      code: 'code1',
      state: state(),
    });
    if (result.status !== 'choose') throw new Error('should ask');
    expect(result.accounts.map((a) => a.username)).toEqual([
      'ivorylane',
      'ivorylane.kids',
    ]);
    expect(graph.subscribe).not.toHaveBeenCalled();
    expect(JSON.stringify([...kept.values()])).not.toContain('merchant-token');

    // Not one they shared, and not someone else's to choose.
    await expect(
      service.choose(user, { choice: result.choice, accountId: '9' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.choose({ id: 'u2', companyId: 'c1' } as any, {
        choice: result.choice,
        accountId: '1785',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);

    await service.choose(user, { choice: result.choice, accountId: '1785' });
    expect(graph.subscribe).toHaveBeenCalledWith('merchant-token', '1785');
    expect(kept.size).toBe(0);
  });

  it('says what to do when nothing was shared, or not enough allowed', async () => {
    const none = setup({ accounts: [] });
    await expect(
      none.service.complete(user, { code: 'c', state: state() }),
    ).rejects.toThrow(/Business or Creator/);

    const refused = setup({ subscribeFails: true });
    await expect(
      refused.service.complete(user, { code: 'c', state: state() }),
    ).rejects.toThrow(/allow everything/);
    expect(refused.db.writes).toEqual([]);
  });

  it('disconnecting deletes the token and switches the agent off there', async () => {
    const { service, db, channels, graph } = setup();
    channels.forStore.mockResolvedValue({
      id: 'ch1',
      companyId: 'c1',
      storeId: 's1',
      externalAccountId: '1784',
      username: 'ivorylane',
      tokenEnc: 'sealed',
    } as never);
    // Meta being down doesn't keep the account connected.
    graph.unsubscribe.mockRejectedValue(new Error('down'));
    expect(await service.disconnect(user, 's1')).toEqual({
      disconnected: true,
    });
    expect(db.writes[0]).toMatchObject({
      status: 'disconnected',
      tokenEnc: null,
    });
    expect(Object.keys(db.writes[1])).toContain('channels');
  });

  it("doesn't take an account that works in another store", async () => {
    const other = setup({
      elsewhere: {
        id: 'ch9',
        companyId: 'c9',
        storeId: 's9',
        status: 'connected',
      },
    });
    const error = await other.service
      .complete(user, { code: 'c', state: state() })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConflictException);
    expect((error as Error).message).toMatch(/another SalesCenta account/);

    // One that stopped working there can move.
    const moved = setup({
      elsewhere: {
        id: 'ch9',
        companyId: 'c9',
        storeId: 's9',
        status: 'needs_reconnect',
        tokenEnc: 'x',
      },
    });
    const result = await moved.service.complete(user, {
      code: 'c',
      state: state(),
    });
    expect(result.status).toBe('connected');
    expect(moved.db.writes[0]).toMatchObject({
      status: 'disconnected',
      tokenEnc: null,
    });
  });
});
