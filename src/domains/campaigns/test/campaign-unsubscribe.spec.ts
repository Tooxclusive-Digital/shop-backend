import { BadRequestException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { CampaignUnsubscribeService } from '../services/campaign-unsubscribe.service';

const COMPANY = 'co-1';
const CAMPAIGN = 'campaign-1';

/**
 * A stand-in database: each update hands back the rows it changed, the
 * select hands back the sent row for older links, and inserts are kept.
 */
function setup(
  opts: {
    changedSubscribers?: number;
    changedCustomers?: number;
    sentCampaignId?: string;
    insertFails?: boolean;
  } = {},
) {
  const inserted: Record<string, unknown>[] = [];
  const changed = [opts.changedSubscribers ?? 0, opts.changedCustomers ?? 0];

  const tx = {
    update: jest.fn(() => {
      const rows = Array.from({ length: changed.shift() ?? 0 }, (_, i) => ({
        id: `row-${i}`,
      }));
      const chain = {
        set: () => chain,
        where: () => chain,
        returning: () => chain,
        execute: async () => rows,
      };
      return chain;
    }),
  };

  const select = jest.fn(() => {
    const chain = {
      from: () => chain,
      where: () => chain,
      orderBy: () => chain,
      limit: () => chain,
      execute: async () =>
        opts.sentCampaignId ? [{ campaignId: opts.sentCampaignId }] : [],
    };
    return chain;
  });

  const db = {
    transaction: (run: (t: typeof tx) => Promise<boolean>) => run(tx),
    select,
    insert: () => ({
      values: (row: Record<string, unknown>) => ({
        execute: async () => {
          if (opts.insertFails) throw new Error('campaign deleted');
          inserted.push(row);
        },
      }),
    }),
  };

  const jwt = new JwtService({ secret: 'test-secret' });
  const incrementStat = jest.fn(async () => undefined);
  const service = new CampaignUnsubscribeService(
    db as any,
    jwt,
    { get: () => 'https://api.example.com' } as any,
    { incrementStat } as any,
  );

  return { service, jwt, tx, select, inserted, incrementStat };
}

describe('CampaignUnsubscribeService.unsubscribeByToken', () => {
  const link = (service: CampaignUnsubscribeService) =>
    service.generateToken(COMPANY, ' Ada@Example.com ', CAMPAIGN);

  it('counts the unsubscribe against the campaign in the link', async () => {
    const { service, inserted, incrementStat, select } = setup({
      changedCustomers: 1,
    });

    await service.unsubscribeByToken(link(service));

    expect(inserted).toEqual([
      {
        companyId: COMPANY,
        campaignId: CAMPAIGN,
        recipientEmail: 'ada@example.com',
        eventType: 'unsubscribed',
      },
    ]);
    expect(incrementStat).toHaveBeenCalledTimes(1);
    expect(incrementStat).toHaveBeenCalledWith(CAMPAIGN, 'unsubscribeCount');
    expect(select).not.toHaveBeenCalled();
  });

  it('counts one person once when they are a subscriber and a customer', async () => {
    const { service, inserted, incrementStat } = setup({
      changedSubscribers: 1,
      changedCustomers: 2,
    });

    await service.unsubscribeByToken(link(service));

    expect(inserted).toHaveLength(1);
    expect(incrementStat).toHaveBeenCalledTimes(1);
  });

  it('does not count someone who had already unsubscribed', async () => {
    const { service, inserted, incrementStat } = setup();

    await expect(service.unsubscribeByToken(link(service))).resolves.toEqual({
      email: 'ada@example.com',
    });

    expect(inserted).toHaveLength(0);
    expect(incrementStat).not.toHaveBeenCalled();
  });

  it('finds the campaign for links sent before it was in the token', async () => {
    const { service, jwt, inserted, incrementStat } = setup({
      changedSubscribers: 1,
      sentCampaignId: 'older-campaign',
    });
    const old = jwt.sign({ companyId: COMPANY, email: 'ada@example.com' });

    await service.unsubscribeByToken(old);

    expect(inserted[0]).toMatchObject({ campaignId: 'older-campaign' });
    expect(incrementStat).toHaveBeenCalledWith(
      'older-campaign',
      'unsubscribeCount',
    );
  });

  it('still unsubscribes when an older link matches no campaign', async () => {
    const { service, jwt, tx, inserted, incrementStat } = setup({
      changedSubscribers: 1,
    });
    const old = jwt.sign({ companyId: COMPANY, email: 'ada@example.com' });

    await expect(service.unsubscribeByToken(old)).resolves.toBeDefined();

    expect(tx.update).toHaveBeenCalledTimes(2);
    expect(inserted).toHaveLength(0);
    expect(incrementStat).not.toHaveBeenCalled();
  });

  it('still unsubscribes when the count cannot be saved', async () => {
    const { service, tx } = setup({ changedCustomers: 1, insertFails: true });

    await expect(service.unsubscribeByToken(link(service))).resolves.toEqual({
      email: 'ada@example.com',
    });

    expect(tx.update).toHaveBeenCalledTimes(2);
  });

  it('refuses a link that was tampered with, and changes nothing', async () => {
    const { service, tx, inserted } = setup({ changedCustomers: 1 });

    await expect(
      service.unsubscribeByToken(`${link(service)}x`),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(tx.update).not.toHaveBeenCalled();
    expect(inserted).toHaveLength(0);
  });
});
