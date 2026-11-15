/// <reference types="jest" />
import { ResendProvider } from 'src/domains/notification/email/resend.provider';
import { runInDemo } from '../demo-context';

/**
 * The public demo sends no real mail: ResendProvider drops a message sent
 * during a demo request, to only made-up people, or from a .invalid
 * address, and answers as if Resend had accepted it.
 */
describe('ResendProvider in the public demo', () => {
  const make = () => {
    const provider = new ResendProvider({ get: () => 're_test_key' } as any);
    const real = jest.fn(async () => ({ data: { id: 'real' }, error: null }));
    // The provider wraps the client's send in its constructor; swap the
    // network call underneath that wrapper.
    (provider.client as any).post = real;
    return { provider, real };
  };

  const mail = (over: Record<string, unknown> = {}) => ({
    from: '"Shop" <orders@salescenta.com>',
    to: 'tyler@gmail.com',
    subject: 'Hi',
    html: '<p>Hi</p>',
    ...over,
  });

  it('sends a normal message', async () => {
    const { provider, real } = make();
    await provider.client.emails.send(mail() as any);
    expect(real).toHaveBeenCalled();
  });

  it('drops anything sent during a demo request', async () => {
    const { provider, real } = make();
    const res = await runInDemo('c1', () =>
      provider.client.emails.send(mail() as any),
    );
    expect(real).not.toHaveBeenCalled();
    expect(res.error).toBeNull();
  });

  it('drops mail from the demo store (.invalid), even outside a request', async () => {
    const { provider, real } = make();
    await provider.client.emails.send(
      mail({ from: '"Ìtura" <orders@demo.salescenta.invalid>' }) as any,
    );
    expect(real).not.toHaveBeenCalled();
  });

  it('drops mail only to made-up people, but not when a real person is on it', async () => {
    const { provider, real } = make();
    await provider.client.emails.send(
      mail({ to: ['ada@example.com', 'demo@salescenta.com'] }) as any,
    );
    expect(real).not.toHaveBeenCalled();
    await provider.client.emails.send(
      mail({ to: ['ada@example.com', 'tyler@gmail.com'] }) as any,
    );
    expect(real).toHaveBeenCalledTimes(1);
  });
});
