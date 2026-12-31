import type { JobInfo } from 'src/infrastructure/schedule/job-catalogue';
import { JobRunRow, jobState, notYetEmailed } from '../health-rules';

const NOW = new Date('2026-12-31T06:00:00Z');
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3_600_000);

const daily: JobInfo = {
  label: 'Daily',
  does: '',
  every: 'Every day',
  lateAfter: 26 * 60,
};
const often: JobInfo = { ...daily, every: 'Every 15 minutes', lateAfter: 60 };

const run = (over: Partial<JobRunRow>): JobRunRow => ({
  job: 'x',
  firstRunAt: hoursAgo(500),
  lastRunAt: hoursAgo(0.1),
  lastDurationMs: 10,
  lastStatus: 'ok',
  lastOkAt: hoursAgo(0.1),
  lastError: null,
  lastErrorAt: null,
  errorsInARow: 0,
  ...over,
});

describe('jobState', () => {
  it('is fine inside its usual gap and late after it', () => {
    const at = (h: number) =>
      jobState(daily, run({ lastRunAt: hoursAgo(h) }), hoursAgo(500), NOW);
    expect(at(24)).toBe('ok');
    expect(at(27)).toBe('late');
  });

  it('counts one error on a daily job, three in a row on a frequent one', () => {
    const state = (info: JobInfo, errorsInARow: number) =>
      jobState(info, run({ errorsInARow }), hoursAgo(500), NOW);
    expect(state(daily, 1)).toBe('error');
    expect(state(often, 2)).toBe('ok');
    expect(state(often, 3)).toBe('error');
  });

  it('waits for a job that has not had its first turn yet', () => {
    expect(jobState(daily, undefined, null, NOW)).toBe('waiting');
    expect(jobState(daily, undefined, hoursAgo(5), NOW)).toBe('waiting');
    expect(jobState(daily, undefined, hoursAgo(30), NOW)).toBe('late');
  });
});

describe('notYetEmailed', () => {
  it('leaves out what the owners already know', () => {
    expect(notYetEmailed(['a', 'b'], ['a', 'gone'])).toEqual(['b']);
    expect(notYetEmailed([], ['a'])).toEqual([]);
  });
});
