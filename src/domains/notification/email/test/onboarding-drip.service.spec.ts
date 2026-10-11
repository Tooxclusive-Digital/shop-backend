import { OnboardingDripService } from '../services/onboarding-drip.service';

/**
 * A new merchant used to get three onboarding emails in three days on top
 * of verification. Now: the welcome at signup, and one follow-up two days
 * later only for a merchant who hasn't added a product and isn't being
 * onboarded by hand.
 *
 * The query builder is stubbed: each select() resolves to the next batch
 * of rows, in the order the service asks (user, setting, product).
 */
describe('OnboardingDripService', () => {
  const make = (selects: unknown[][] = []) => {
    const queue = [...selects];
    const chain = () => {
      const c: Record<string, unknown> = {};
      for (const m of ['from', 'where', 'limit', 'innerJoin']) c[m] = () => c;
      c.execute = async () => queue.shift() ?? [];
      return c;
    };
    const emailQueue = { add: jest.fn() };
    const send = jest.fn().mockResolvedValue({});
    const svc = new OnboardingDripService(
      emailQueue as any,
      { client: { emails: { send } } } as any,
      { select: () => chain() } as any,
    );
    return { svc, emailQueue, send };
  };

  const payload = { email: 'ada@example.com', firstName: 'Ada' };

  it('schedules the welcome now and one follow-up two days later', async () => {
    const { svc, emailQueue } = make();

    await svc.scheduleForNewMerchant(payload);

    const steps = emailQueue.add.mock.calls.map(([, data, opts]) => [
      data.step,
      opts.delay,
    ]);
    expect(steps).toEqual([
      ['welcome', 0],
      ['getting-started', 2 * 24 * 60 * 60 * 1000],
    ]);
  });

  it('drops a day-3 tips email queued before the change', async () => {
    const { svc, send } = make();

    await svc.sendStep({ ...payload, step: 'tips-support' });

    expect(send).not.toHaveBeenCalled();
  });

  it('skips the follow-up for a merchant who already has products', async () => {
    const { svc, send } = make([
      [{ companyId: 'co-1' }], // user
      [], // no mute setting
      [{ id: 'prod-1' }], // a product
    ]);

    await svc.sendStep({ ...payload, step: 'getting-started' });

    expect(send).not.toHaveBeenCalled();
  });

  it('skips the follow-up when trial emails are muted', async () => {
    const { svc, send } = make([[{ companyId: 'co-1' }], [{ value: true }]]);

    await svc.sendStep({ ...payload, step: 'getting-started' });

    expect(send).not.toHaveBeenCalled();
  });

  it('sends the follow-up to a merchant who has not started', async () => {
    const { svc, send } = make([[{ companyId: 'co-1' }], [], []]);

    await svc.sendStep({ ...payload, step: 'getting-started' });

    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'ada@example.com',
        subject: 'A few things worth setting up this week',
      }),
    );
  });

  it('always sends the welcome', async () => {
    const { svc, send } = make();

    await svc.sendStep({ ...payload, step: 'welcome' });

    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({ subject: 'Welcome to SalesCenta, Ada!' }),
    );
  });
});
