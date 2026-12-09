import { BadRequestException } from '@nestjs/common';
import { EmailSenderConfigService } from '../services/email-sender-config.service';

describe('EmailSenderConfigService.upsertConfig', () => {
  const serviceWith = (verified: boolean) =>
    new EmailSenderConfigService(
      {} as any,
      {} as any,
      { canSendFrom: jest.fn(async () => verified) } as any,
    );

  it('refuses a From address on a domain not verified for sending', async () => {
    const save = serviceWith(false).upsertConfig('co-1', 'store-1', {
      fromEmail: 'hello@lsahome.co',
      fromName: 'LSA Home',
    } as any);

    await expect(save).rejects.toBeInstanceOf(BadRequestException);
    await expect(save).rejects.toThrow(
      "lsahome.co isn't set up for sending yet",
    );
  });
});
