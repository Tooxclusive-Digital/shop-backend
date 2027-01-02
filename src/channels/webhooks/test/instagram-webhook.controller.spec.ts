import {
  ForbiddenException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { createHmac } from 'node:crypto';
import { InstagramWebhookController } from '../instagram-webhook.controller';

const payload = {
  object: 'instagram',
  entry: [{ id: '1784', messaging: [{ message: { mid: 'm1' } }] }],
};
const rawBody = Buffer.from(JSON.stringify(payload));
const signature = (secret: string) =>
  `sha256=${createHmac('sha256', secret).update(rawBody).digest('hex')}`;

describe('InstagramWebhookController', () => {
  const before = { ...process.env };
  beforeEach(() => {
    process.env.META_APP_SECRET = 'app-secret';
    process.env.META_WEBHOOK_VERIFY_TOKEN = 'verify-me';
  });
  afterAll(() => {
    process.env = before;
  });

  function setup() {
    const inbound = { receive: jest.fn(async () => undefined) };
    const reply: any = {
      type: jest.fn(() => reply),
      send: jest.fn(() => reply),
    };
    return {
      controller: new InstagramWebhookController(inbound as never),
      inbound,
      reply,
    };
  }

  it("answers Meta's check of the address with its challenge", () => {
    const { controller, reply } = setup();
    controller.verify('subscribe', 'verify-me', '12345', reply);
    expect(reply.type).toHaveBeenCalledWith('text/plain');
    expect(reply.send).toHaveBeenCalledWith('12345');

    expect(() =>
      controller.verify('subscribe', 'wrong', '12345', reply),
    ).toThrow(ForbiddenException);
    delete process.env.META_WEBHOOK_VERIFY_TOKEN;
    expect(() => controller.verify('subscribe', '', '12345', reply)).toThrow(
      ForbiddenException,
    );
  });

  it('takes a signed call', async () => {
    const { controller, inbound } = setup();
    await controller.receive(
      { rawBody, body: payload },
      signature('app-secret'),
    );
    expect(inbound.receive).toHaveBeenCalledWith(payload);
  });

  it('reads nothing from a call that is not signed by Meta', async () => {
    for (const bad of [undefined, signature('someone-else')]) {
      const { controller, inbound } = setup();
      await expect(
        controller.receive({ rawBody, body: payload }, bad),
      ).rejects.toBeInstanceOf(UnauthorizedException);
      expect(inbound.receive).not.toHaveBeenCalled();
    }
  });

  it("refuses when it can't check or can't queue, so Meta sends it again", async () => {
    const { controller, inbound } = setup();
    inbound.receive.mockRejectedValue(new Error('redis is down'));
    await expect(
      controller.receive({ rawBody, body: payload }, signature('app-secret')),
    ).rejects.toThrow('redis is down');
    delete process.env.META_APP_SECRET;
    await expect(
      controller.receive({ rawBody, body: payload }, signature('app-secret')),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });
});
