/// <reference types="jest" />
import { LoginVerificationService } from 'src/domains/auth/services/login-verification.service';
import { AuthEmailController } from 'src/channels/admin/auth/controllers/auth-email.controller';

/**
 * The sign-in code is the second factor only if it reaches the person
 * through their inbox and nowhere else. Resending once returned the code
 * in the HTTP response, so anyone holding the password could read it there.
 */
describe('LoginVerificationService sign-in codes', () => {
  const setup = () => {
    const saved: Record<string, unknown>[] = [];
    const db = {
      select: () => ({
        from: () => ({
          where: async () => [{ id: 'u1', email: 'owner@example.com' }],
        }),
      }),
      update: () => ({
        set: (values: Record<string, unknown>) => {
          saved.push(values);
          return { where: () => ({ execute: async () => undefined }) };
        },
      }),
    };
    const email = { sendVerifyLogin: jest.fn() };
    const jwt = { verifyAsync: jest.fn().mockResolvedValue({ sub: 'u1' }) };
    const config = { get: () => 'secret' };
    const service = new LoginVerificationService(
      db as any,
      email as any,
      jwt as any,
      config as any,
    );
    return { service, saved, email };
  };

  it.each([
    [
      'first code',
      (s: LoginVerificationService) => s.generateVerificationToken('u1'),
    ],
    [
      'resent code',
      (s: LoginVerificationService) => s.regenerateVerificationToken('temp'),
    ],
  ])('emails a %s and never returns it', async (_what, send) => {
    const { service, saved, email } = setup();

    await expect(send(service)).resolves.toBeUndefined();

    const [to, code] = email.sendVerifyLogin.mock.calls[0];
    expect(to).toBe('owner@example.com');
    expect(code).toMatch(/^\d{6}$/);
    expect(saved[0]).toMatchObject({ verificationCode: code });
  });

  it('answers a resend request without the code', async () => {
    const { service, email } = setup();
    const controller = new AuthEmailController({} as any, {} as any, service);

    const reply = await controller.resendCode('temp');

    const code = email.sendVerifyLogin.mock.calls[0][1];
    expect(reply).toEqual({ message: 'Verification code sent' });
    expect(JSON.stringify(reply)).not.toContain(code);
  });
});
