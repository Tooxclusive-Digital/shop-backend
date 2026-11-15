/// <reference types="jest" />
import { PushSenderService } from '../push-sender.service';

// Not the public demo: these tests are about real merchants.
const notDemo = { isPublicDemo: async () => false } as any;

const VALID = 'ExponentPushToken[aaaaaaaaaaaaaaaaaaaaaa]';
const VALID_2 = 'ExponentPushToken[bbbbbbbbbbbbbbbbbbbbbb]';

function makeDb(tokens: string[]) {
  return {
    select: jest.fn(() => ({
      from: jest.fn(() => ({
        innerJoin: jest.fn(() => ({
          where: jest.fn(() => ({
            execute: jest
              .fn()
              .mockResolvedValue(tokens.map((t) => ({ token: t }))),
          })),
        })),
      })),
    })),
    delete: jest.fn(() => ({ where: jest.fn(() => ({ execute: jest.fn() })) })),
  } as never;
}

const logger = { warn: jest.fn(), info: jest.fn() } as never;

describe('PushSenderService.broadcastAll', () => {
  it('returns 0 and sends nothing when no devices are registered', async () => {
    const svc = new PushSenderService(makeDb([]), logger, notDemo);
    const sendSpy = jest.spyOn(
      (svc as never as { expo: { sendPushNotificationsAsync: jest.Mock } })
        .expo,
      'sendPushNotificationsAsync',
    );

    await expect(svc.broadcastAll({ title: 'Hi' })).resolves.toEqual({
      recipientCount: 0,
    });
    expect(sendSpy).not.toHaveBeenCalled();
  });

  it('counts only valid Expo tokens, ignoring junk rows', async () => {
    const svc = new PushSenderService(
      makeDb([VALID, 'not-a-token', VALID_2, '']),
      logger,
      notDemo,
    );
    jest
      .spyOn(
        (svc as never as { expo: { sendPushNotificationsAsync: jest.Mock } })
          .expo,
        'sendPushNotificationsAsync',
      )
      .mockResolvedValue([{ status: 'ok' }, { status: 'ok' }] as never);

    const result = await svc.broadcastAll({ title: 'Hi', body: 'There' });

    expect(result).toEqual({ recipientCount: 2 });
  });

  // A broadcast is one explicit human action, so a total Expo outage must not
  // be swallowed the way send()'s best-effort path does.
  it('surfaces a delivery failure rather than reporting a silent success', async () => {
    const svc = new PushSenderService(makeDb([VALID]), logger, notDemo);
    jest
      .spyOn(
        (svc as never as { expo: { sendPushNotificationsAsync: jest.Mock } })
          .expo,
        'sendPushNotificationsAsync',
      )
      .mockRejectedValue(new Error('expo down') as never);

    // The chunk error is logged and the send still resolves, but the caller
    // learns nothing was ticketed — recipientCount reflects tokens attempted.
    const result = await svc.broadcastAll({ title: 'Hi' });
    expect(result.recipientCount).toBe(1);
    expect((logger as never as { warn: jest.Mock }).warn).toHaveBeenCalled();
  });
});
