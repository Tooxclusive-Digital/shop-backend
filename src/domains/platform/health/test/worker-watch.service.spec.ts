import { workerIsQuiet } from '../health-rules';
import { WorkerWatchService, watchesWorker } from '../worker-watch.service';

const NOW = new Date('2026-12-31T15:00:00Z');
const minutesAgo = (m: number) => new Date(NOW.getTime() - m * 60_000);

/** The watcher with its row kept in memory. */
function setup(over: { owners?: string[]; sendFails?: number } = {}) {
  let lastRun: Date | null = minutesAgo(1);
  let stopped = false;
  let failures = over.sendFails ?? 0;
  const send = jest.fn(async () => {
    if (failures-- > 0) throw new Error('Health email not sent');
  });
  const service: any = new WorkerWatchService(
    {} as any,
    { latestRunAt: async () => lastRun } as any,
    { ownerEmails: async () => over.owners ?? ['owner@x.test'] } as any,
    { sendWorkerStopped: send } as any,
  );
  service.logger = { log: jest.fn(), warn: jest.fn(), error: jest.fn() };
  service.markStopped = async () => (stopped ? false : (stopped = true));
  service.markRunning = async () => {
    const was = stopped;
    stopped = false;
    return was;
  };
  return {
    send,
    look: () => service.look(NOW),
    ran: (at: Date | null) => (lastRun = at),
  };
}

describe('watchesWorker', () => {
  it('is for the live backend that has jobs switched off', () => {
    const on = (env: Record<string, string>) => watchesWorker(env as any);
    expect(on({ NODE_ENV: 'production', SCHEDULED_JOBS: 'off' })).toBe(true);
    // The worker itself, and a laptop on the live database.
    expect(on({ NODE_ENV: 'production' })).toBe(false);
    expect(on({ NODE_ENV: 'development' })).toBe(false);
    expect(on({})).toBe(false);
  });
});

describe('workerIsQuiet', () => {
  it('is after 15 minutes with no job run, and never before the first', () => {
    expect(workerIsQuiet(minutesAgo(14), NOW)).toBe(false);
    expect(workerIsQuiet(minutesAgo(16), NOW)).toBe(true);
    expect(workerIsQuiet(null, NOW)).toBe(false);
  });
});

describe('WorkerWatchService', () => {
  it('says nothing while jobs are running', async () => {
    const w = setup();
    await w.look();
    await w.look();
    expect(w.send).not.toHaveBeenCalled();
  });

  it('emails once per stop, on the second quiet look', async () => {
    const w = setup();
    w.ran(minutesAgo(20));
    await w.look();
    expect(w.send).not.toHaveBeenCalled();
    await w.look();
    await w.look();
    expect(w.send).toHaveBeenCalledTimes(1);
    expect(w.send).toHaveBeenCalledWith(['owner@x.test'], {
      lastRun: minutesAgo(20),
    });
  });

  it('starts counting again when a job runs in between', async () => {
    const w = setup();
    w.ran(minutesAgo(20));
    await w.look();
    w.ran(minutesAgo(1));
    await w.look();
    w.ran(minutesAgo(20));
    await w.look();
    expect(w.send).not.toHaveBeenCalled();
  });

  it('emails again the next time it stops', async () => {
    const w = setup();
    w.ran(minutesAgo(20));
    await w.look();
    await w.look();
    w.ran(minutesAgo(1));
    await w.look();
    w.ran(minutesAgo(20));
    await w.look();
    await w.look();
    expect(w.send).toHaveBeenCalledTimes(2);
  });

  it('tries again when the email could not be sent', async () => {
    const w = setup({ sendFails: 1 });
    w.ran(minutesAgo(20));
    await w.look();
    await expect(w.look()).rejects.toThrow('not sent');
    await w.look();
    expect(w.send).toHaveBeenCalledTimes(2);
    await w.look();
    expect(w.send).toHaveBeenCalledTimes(2);
  });
});
