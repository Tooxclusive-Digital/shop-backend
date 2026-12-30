import {
  AutomationSweepService,
  isSummaryDay,
} from '../automation-sweep.service';
import { describe as describeEntry } from '../automation-log.service';
import { longestWaiting } from 'src/domains/pipeline/website-leads.listener';

const at = (iso: string) => new Date(iso);

/** 10:40 in Lagos, inside the sending hours. */
const MORNING = at('2026-12-30T09:40:00Z');
const NIGHT = at('2026-12-30T21:40:00Z');

function item(id: string, email: string | null) {
  return {
    rule: 'invoice',
    subjectId: id,
    step: 'first',
    dedupeKey: `invoice:${id}:first`,
    email,
    failed: false,
    since: at('2026-12-25T09:00:00Z'),
    data: {},
  };
}

function setup(items: any[], opts: { results?: string[]; today?: any[] } = {}) {
  const results = [...(opts.results ?? [])];
  const sender = {
    releaseStuck: jest.fn(),
    store: jest.fn(async () => ({ name: 'Ivory Lane' })),
    compose: jest.fn(() => 'Hello'),
    sendEmail: jest.fn(async (..._args: any[]) => results.shift() ?? 'sent'),
  };
  // Every select ends in execute(): the company first, then who has
  // been emailed today.
  const answers = [[{ timezone: 'Africa/Lagos' }], opts.today ?? []];
  const query: any = new Proxy(
    {},
    {
      get: (_t, key) =>
        key === 'execute' ? async () => answers.shift() ?? [] : () => query,
    },
  );
  const sweep = new AutomationSweepService(
    { select: () => query } as any,
    { get: () => 'https://app.example' } as any,
    { bumpCompanyVersion: jest.fn() } as any,
    { isPluginEnabled: jest.fn(async () => true) } as any,
    {
      storesOn: jest.fn(async (rule: string) =>
        rule === 'invoice'
          ? [
              {
                companyId: 'c',
                storeId: 's',
                mode: 'auto',
                config: {},
                updatedByUserId: 'u',
              },
            ]
          : [],
      ),
    } as any,
    { list: jest.fn(async () => items) } as any,
    sender as any,
    {} as any,
    {} as any,
  );
  return { sweep, sender };
}

describe('the automations sweep', () => {
  it('emails in sending hours only', async () => {
    const day = setup([item('1', 'a@example.com')]);
    await day.sweep.sweep(MORNING);
    expect(day.sender.sendEmail).toHaveBeenCalledTimes(1);

    const night = setup([item('1', 'a@example.com')]);
    await night.sweep.sweep(NIGHT);
    expect(night.sender.sendEmail).not.toHaveBeenCalled();
  });

  it('writes to one person once a day, whatever they have open', async () => {
    const { sweep, sender } = setup(
      [
        item('1', 'a@example.com'),
        item('2', 'A@example.com'),
        item('3', 'b@example.com'),
        item('4', 'c@example.com'),
      ],
      { today: [{ to: 'b@example.com' }] },
    );
    await sweep.sweep(MORNING);
    expect(
      sender.sendEmail.mock.calls.map(([i]) => (i as any).subjectId),
    ).toEqual(['1', '4']);
  });

  it('stops when the company is out of credits', async () => {
    const { sweep, sender } = setup(
      [item('1', 'a@example.com'), item('2', 'b@example.com')],
      { results: ['no_credits'] },
    );
    await sweep.sweep(MORNING);
    expect(sender.sendEmail).toHaveBeenCalledTimes(1);
  });

  it('leaves customers with no email to a person', async () => {
    const { sweep, sender } = setup([item('1', null)]);
    await sweep.sweep(MORNING);
    expect(sender.sendEmail).not.toHaveBeenCalled();
  });

  it('sends the weekly summary on its day', () => {
    expect(isSummaryDay('monday', at('2026-12-28T07:40:00Z'))).toBe(true);
    expect(isSummaryDay('friday', at('2026-12-28T07:40:00Z'))).toBe(false);
    // Just after midnight in Lagos, still Sunday in UTC.
    expect(isSummaryDay('monday', at('2026-12-27T23:40:00Z'))).toBe(true);
  });
});

describe('the record', () => {
  it('says what happened, in words', () => {
    expect(describeEntry('quote', 'sent', 16, true)).toBe(
      'Emailed 16 customers about their quotes',
    );
    expect(describeEntry('quote', 'sent', 1, false, 'Tobi')).toBe(
      'Tobi messaged 1 customer about their quote',
    );
    expect(describeEntry('orders', 'sent', 9, false)).toBe(
      'The team marked 9 orders as sent',
    );
    expect(describeEntry('deals', 'owner', 1, true)).toBe(
      'Gave 1 new deal an owner',
    );
  });
});

describe('whose turn it is', () => {
  it('goes to someone never given one, then whoever waited longest', () => {
    expect(longestWaiting(['a', 'b'], [])).toBe('a');
    expect(
      longestWaiting(['a', 'b'], [{ userId: 'a', at: '2026-12-01' }]),
    ).toBe('b');
    expect(
      longestWaiting(
        ['a', 'b'],
        [
          { userId: 'a', at: '2026-12-01' },
          { userId: 'b', at: '2026-12-20' },
        ],
      ),
    ).toBe('a');
  });
});
