import { scheduledJobsEnabled } from '../scheduled-jobs';

describe('scheduledJobsEnabled', () => {
  it('runs jobs in production only', () => {
    expect(scheduledJobsEnabled({ NODE_ENV: 'production' })).toBe(true);
    expect(scheduledJobsEnabled({ NODE_ENV: 'development' })).toBe(false);
    expect(scheduledJobsEnabled({})).toBe(false);
  });

  it('lets SCHEDULED_JOBS override it either way', () => {
    expect(
      scheduledJobsEnabled({ NODE_ENV: 'development', SCHEDULED_JOBS: 'on' }),
    ).toBe(true);
    expect(
      scheduledJobsEnabled({ NODE_ENV: 'production', SCHEDULED_JOBS: 'OFF' }),
    ).toBe(false);
    expect(
      scheduledJobsEnabled({ NODE_ENV: 'production', SCHEDULED_JOBS: 'maybe' }),
    ).toBe(true);
  });
});
