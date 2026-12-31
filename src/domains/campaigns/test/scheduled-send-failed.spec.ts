import { BadRequestException } from '@nestjs/common';
import { CampaignSendService } from '../services/campaign-send.service';

/** A scheduled email that can't start: back to draft, with the reason kept. */
describe('a scheduled campaign that cannot start', () => {
  const run = async (failure: Error) => {
    const campaigns = {
      listDueScheduled: jest
        .fn()
        .mockResolvedValue([{ id: 'campaign-1', companyId: 'company-1' }]),
      returnScheduledToDraft: jest.fn(),
    };
    const service = Object.create(
      CampaignSendService.prototype,
    ) as CampaignSendService;
    Object.assign(service, {
      logger: { log: jest.fn(), error: jest.fn() },
      campaignService: campaigns,
      sendNow: jest.fn().mockRejectedValue(failure),
    });
    await service.processDueScheduled();
    return campaigns.returnScheduledToDraft.mock.calls;
  };

  it('keeps a reason written to be read', async () => {
    expect(await run(new BadRequestException('Not enough credits'))).toEqual([
      ['company-1', 'campaign-1', 'Not enough credits'],
    ]);
  });

  it("doesn't show the merchant a database error", async () => {
    expect(await run(new Error('relation "x" does not exist'))).toEqual([
      ['company-1', 'campaign-1', 'something went wrong on our side'],
    ]);
  });
});
