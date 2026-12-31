import { PgDialect } from 'drizzle-orm/pg-core';
import { SCHEDULED_SEND_FAILED } from 'src/domains/campaigns/inputs/campaigns.type';
import { HEALTH_CHECKS } from '../health-checks';
import { PlatformHealthService } from '../platform-health.service';

const NOW = new Date('2026-12-31T05:30:00Z');
const [first, second] = HEALTH_CHECKS;

const item = (ref: string) => ({
  ref,
  companyId: 'c1',
  company: 'Ivory Lane',
  label: `Order ${ref}`,
  amountMinor: 100_00,
  currency: 'NGN',
  since: null,
});

/** The service with its reads replaced, to look at who is told what. */
function setup(over: {
  found: any[];
  emailed?: Record<string, string[]>;
  jobs?: any[];
  owners?: string[];
  sendFails?: boolean;
}) {
  const send = jest.fn(async () => {
    if (over.sendFails) throw new Error('Health email not sent');
  });
  const service: any = new PlatformHealthService(
    {} as any,
    {} as any,
    { send } as any,
  );
  service.runChecks = async () => over.found;
  service.savedRows = async () =>
    new Map(
      Object.entries(over.emailed ?? {}).map(([k, emailedRefs]) => [
        k,
        { emailedRefs },
      ]),
    );
  service.jobs = async () => over.jobs ?? [];
  service.ownerEmails = async () => over.owners ?? ['owner@example.com'];
  service.remember = jest.fn(async () => undefined);
  const told = () => Object.fromEntries(service.remember.mock.calls[0][0]);
  return { service, send, told };
}

const found = (check: any, refs: string[]) => ({
  check,
  items: refs.map(item),
  count: refs.length,
  error: null,
});

describe('PlatformHealthService.runAndNotify', () => {
  it('sends nothing when nothing is wrong', async () => {
    const { service, send } = setup({ found: [found(first, [])] });
    await expect(service.runAndNotify(NOW)).resolves.toBe(0);
    expect(send).not.toHaveBeenCalled();
  });

  it('emails only what is new, and remembers all of it', async () => {
    const { service, send, told } = setup({
      found: [found(first, ['a', 'b']), found(second, ['z'])],
      emailed: { [first.key]: ['a'], [second.key]: ['z'] },
    });
    await service.runAndNotify(NOW);
    const [to, { problems }] = send.mock.calls[0] as any;
    expect(to).toEqual(['owner@example.com']);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatchObject({ title: first.title, count: 1 });
    expect(problems[0].items[0].ref).toBe('b');
    expect(told()).toMatchObject({
      [first.key]: ['a', 'b'],
      [second.key]: ['z'],
    });
  });

  it('forgets what went away, so it is sent again if it comes back', async () => {
    const { service, told } = setup({
      found: [found(first, [])],
      emailed: { [first.key]: ['a'] },
    });
    await service.runAndNotify(NOW);
    expect(told()[first.key]).toEqual([]);
  });

  it('says so once when a check could not run, keeping what it knew', async () => {
    const broken = { check: first, items: null, count: 0, error: 'timed out' };
    const one = setup({ found: [broken], emailed: { [first.key]: ['a'] } });
    await one.service.runAndNotify(NOW);
    const { problems } = (one.send.mock.calls[0] as any)[1];
    expect(problems[0].title).toBe(`Couldn't check: ${first.title}`);
    expect(problems[0].means).toBe('timed out');
    expect(one.told()[first.key]).toEqual(['a', 'could-not-run']);

    const again = setup({
      found: [broken],
      emailed: { [first.key]: ['a', 'could-not-run'] },
    });
    await again.service.runAndNotify(NOW);
    expect(again.send).not.toHaveBeenCalled();
  });

  it('tells the owners about a job that stopped, once', async () => {
    const job = {
      key: 'exchange-rates',
      label: 'Exchange rates',
      does: 'Refreshes rates.',
      state: 'late',
    };
    const one = setup({ found: [], jobs: [job, { ...job, state: 'ok' }] });
    await one.service.runAndNotify(NOW);
    expect((one.send.mock.calls[0] as any)[1].problems[0].title).toBe(
      'Job not running: Exchange rates',
    );
    const again = setup({
      found: [],
      jobs: [job],
      emailed: { 'scheduled-jobs': ['exchange-rates'] },
    });
    await again.service.runAndNotify(NOW);
    expect(again.send).not.toHaveBeenCalled();
  });

  it('puts several stopped jobs in one entry', async () => {
    const jobs = ['a', 'b', 'c', 'd', 'e', 'f'].map((key) => ({
      key,
      label: `Job ${key}`,
      does: '',
      state: 'late',
    }));
    const { service, send } = setup({ found: [], jobs });
    await service.runAndNotify(NOW);
    const { problems } = (send.mock.calls[0] as any)[1];
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatchObject({ title: 'Jobs not running', count: 6 });
    expect(problems[0].items).toHaveLength(5);
  });

  it('remembers nothing when the email fails, so it tries again', async () => {
    const { service } = setup({
      found: [found(first, ['a'])],
      sendFails: true,
    });
    await expect(service.runAndNotify(NOW)).rejects.toThrow('not sent');
    expect(service.remember).not.toHaveBeenCalled();
  });
});

describe('HEALTH_CHECKS', () => {
  it('has a key each', () => {
    const keys = HEALTH_CHECKS.map((c) => c.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys).not.toContain('scheduled-jobs');
  });

  it.each(HEALTH_CHECKS.map((c) => [c.key, c] as const))(
    '%s only reads, and returns every column the page needs',
    (_key, check) => {
      const { sql: text, params } = new PgDialect().sqlToQuery(check.query);
      // The one fixed value a check may fill in; never anything from outside.
      expect(params.filter((p) => p !== SCHEDULED_SEND_FAILED)).toEqual([]);
      const withoutComments = text.replace(/--.*$/gm, '');
      expect(withoutComments).not.toMatch(
        /\b(insert|update|delete|alter|drop)\b/i,
      );
      for (const column of ['ref', 'label', 'amount_minor', 'since']) {
        expect(text).toMatch(new RegExp(`\\b${column}\\b`));
      }
    },
  );
});
