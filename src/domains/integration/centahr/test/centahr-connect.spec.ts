import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { CentahrConnectService, sha256 } from '../centahr-connect.service';

/**
 * The approval page and the code exchange: who may approve, where the
 * browser may be sent, and that a code is only ever stored hashed and
 * goes back with CentaHR's state untouched.
 */
describe('CentahrConnectService', () => {
  const env = { ...process.env };
  const REDIRECT = 'http://localhost:8000/api/integrations/salescenta/callback';

  beforeEach(() => {
    process.env.CENTAHR_CLIENT_ID = 'centahr';
    process.env.CENTAHR_CLIENT_SECRET = 'top-secret';
    process.env.CENTAHR_REDIRECT_URIS = `https://hr.example/cb, ${REDIRECT}`;
  });
  afterEach(() => {
    process.env = { ...env };
  });

  function make() {
    const inserted: any[] = [];
    const db: any = {
      insert: () => ({
        values: (v: any) => {
          inserted.push(v);
          return { execute: async () => [] };
        },
      }),
      delete: () => ({ where: () => ({ execute: async () => [] }) }),
    };
    return {
      service: new CentahrConnectService(db, { logAction: jest.fn() } as any),
      inserted,
    };
  }
  const owner: any = { id: 'u1', companyId: 'co', role: 'owner' };

  it('refuses an unknown client or a return address not registered', () => {
    const { service } = make();
    expect(() => service.checkRequest('other', REDIRECT)).toThrow(
      BadRequestException,
    );
    expect(() =>
      service.checkRequest('centahr', 'https://evil.example/cb'),
    ).toThrow(BadRequestException);
    expect(() => service.checkRequest('centahr', REDIRECT)).not.toThrow();
  });

  it('knows nothing of CentaHR while no secret is set', () => {
    delete process.env.CENTAHR_CLIENT_SECRET;
    expect(() => make().service.checkRequest('centahr', REDIRECT)).toThrow(
      BadRequestException,
    );
  });

  it('lets only an owner, as themselves, approve', async () => {
    const { service } = make();
    const input = {
      clientId: 'centahr',
      redirectUri: REDIRECT,
      state: 's',
      allow: true,
    };
    await expect(
      service.decide({ ...owner, role: 'manager' }, input),
    ).rejects.toThrow(ForbiddenException);
    await expect(
      service.decide({ ...owner, impersonatedBy: 'support' }, input),
    ).rejects.toThrow(ForbiddenException);
  });

  it('sends Allow back with a code, stored only as its hash, and the state as it came', async () => {
    const { service, inserted } = make();
    const state = 'abc.def+ghi/=';
    const { redirectTo } = await service.decide(owner, {
      clientId: 'centahr',
      redirectUri: REDIRECT,
      state,
      allow: true,
    });
    const back = new URL(redirectTo);
    expect(`${back.origin}${back.pathname}`).toBe(REDIRECT);
    expect(back.searchParams.get('state')).toBe(state);
    const code = back.searchParams.get('code')!;
    expect(code).toBeTruthy();
    expect(inserted[0]).toMatchObject({
      codeHash: sha256(code),
      companyId: 'co',
      clientId: 'centahr',
      redirectUri: REDIRECT,
      userId: 'u1',
    });
    expect(JSON.stringify(inserted[0])).not.toContain(code);
  });

  it('sends Deny back as access_denied, with no code', async () => {
    const { service, inserted } = make();
    const { redirectTo } = await service.decide(owner, {
      clientId: 'centahr',
      redirectUri: REDIRECT,
      state: 's1',
      allow: false,
    });
    const back = new URL(redirectTo);
    expect(back.searchParams.get('error')).toBe('access_denied');
    expect(back.searchParams.get('state')).toBe('s1');
    expect(back.searchParams.get('code')).toBeNull();
    expect(inserted).toHaveLength(0);
  });

  it('refuses a code exchange with the wrong secret', async () => {
    const { service } = make();
    await expect(
      service.exchange({
        clientId: 'centahr',
        clientSecret: 'wrong',
        code: 'c',
        redirectUri: REDIRECT,
      }),
    ).rejects.toMatchObject({ code: 'invalid_client' });
  });
});
