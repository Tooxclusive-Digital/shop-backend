import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { TokenGeneratorService } from '../token-generator.service';
import { staffUserIdFrom } from 'src/domains/auth/strategies/staff-token';

/**
 * A staff login, signed for real, must pass the staff token rule
 * (staffUserIdFrom, backend #236). Refresh once signed one with no sub, so
 * every session died at its first refresh; the service tests mock the
 * signer, so they didn't notice.
 */
describe('staff login tokens, signed for real', () => {
  const SECRETS: Record<string, string> = {
    JWT_SECRET: 'test-access-secret',
    JWT_REFRESH_SECRET: 'test-refresh-secret',
  };
  const config = {
    get: (key: string) => SECRETS[key],
  } as unknown as ConfigService;
  const jwt = new JwtService({});
  const tokens = new TokenGeneratorService(config, jwt);
  const user = {
    id: '01a13c20-1d3a-74a5-925e-4931d2fe700a',
    email: 'owner@acme.test',
  };

  it('passes the staff token rule, access and refresh alike', async () => {
    const { accessToken, refreshToken } = await tokens.generateToken(user);
    expect(
      staffUserIdFrom(jwt.verify(accessToken, { secret: SECRETS.JWT_SECRET })),
    ).toBe(user.id);
    expect(
      staffUserIdFrom(
        jwt.verify(refreshToken, { secret: SECRETS.JWT_REFRESH_SECRET }),
      ),
    ).toBe(user.id);
  });

  it('refuses claims in place of the user', async () => {
    await expect(
      tokens.generateToken({ sub: user.id, email: user.email } as never),
    ).rejects.toThrow('generateToken needs the user, with its id');
  });
});
