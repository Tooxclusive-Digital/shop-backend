import { DealNotifier } from '../deal-notifier.service';

/** A query chain that resolves to the given rows wherever it's awaited. */
function rows(result: unknown[]) {
  const chain: any = {};
  for (const m of ['select', 'from', 'innerJoin', 'where']) {
    chain[m] = () => chain;
  }
  chain.execute = async () => result;
  return chain;
}

describe('DealNotifier', () => {
  const actor = { id: 'amaka', companyId: 'co', permissions: [] };
  const deal = {
    id: 'd1',
    storeId: 's1',
    title: 'Lobby refit',
    customerName: 'Cedar Court Hotel',
  };

  function make(dealRows = [deal]) {
    const db: any = {
      select: (fields: Record<string, unknown>) =>
        'customerName' in fields
          ? rows(dealRows).select()
          : rows([
              { id: 'amaka', name: 'Amaka Obi', email: 'a@x.test' },
            ]).select(),
    };
    const notifications = { create: jest.fn(async () => ({})) };
    return {
      notifier: new DealNotifier(db, notifications as any),
      notifications,
    };
  }

  it('never tells people about what they did themselves', async () => {
    const { notifier, notifications } = make();
    await notifier.addedToDeal(actor, 'd1', 'amaka');
    await notifier.handedOver(actor, ['d1'], 'amaka');
    await notifier.followUpAssigned(actor, {
      dealId: 'd1',
      userId: 'amaka',
      dueOn: '2026-10-20',
      body: null,
    });
    expect(notifications.create).not.toHaveBeenCalled();
  });

  it('says who gave the follow-up, what it is and when', async () => {
    const { notifier, notifications } = make();
    await notifier.followUpAssigned(actor, {
      dealId: 'd1',
      userId: 'kunle',
      dueOn: '2026-10-20',
      body: 'Send the fabric swatches',
    });
    expect(notifications.create).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'kunle',
        type: 'follow_up_assigned',
        title: 'Amaka Obi gave you a follow-up',
        body: 'Cedar Court Hotel: Send the fabric swatches. Due Tue 20 Oct.',
        data: { dealId: 'd1' },
        channel: 'both',
      }),
    );
  });

  it('sums up a bulk hand-over in one message', async () => {
    const { notifier, notifications } = make([
      deal,
      { ...deal, id: 'd2', customerName: 'Palmgrove Suites' },
      { ...deal, id: 'd3', customerName: 'Kemi Lawal' },
    ]);
    await notifier.handedOver(actor, ['d1', 'd2', 'd3'], 'kunle');
    expect(notifications.create).toHaveBeenCalledTimes(1);
    expect(notifications.create).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'added_to_deal',
        title: 'Amaka Obi handed you 3 deals',
        body: "Cedar Court Hotel and 2 more. They're yours now.",
        data: {},
      }),
    );
  });

  it("doesn't let a failed notification fail the change", async () => {
    const { notifier, notifications } = make();
    notifications.create.mockRejectedValueOnce(new Error('push down'));
    await expect(
      notifier.addedToDeal(actor, 'd1', 'kunle'),
    ).resolves.toBeUndefined();
  });
});
