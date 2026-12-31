import 'reflect-metadata';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JOBS } from '../job-catalogue';
import {
  errorFromLogArgs,
  JobRun,
  noteJobError,
  setJobRecorder,
  TrackJob,
} from '../track-job';

const Mark = (): MethodDecorator => (_t, _n, d: PropertyDescriptor) => {
  Reflect.defineMetadata('SCHEDULE', 'daily', d.value);
};

class Jobs {
  constructor(private readonly name = 'wallet') {}

  @TrackJob('wallet-release')
  async fine() {
    return this.name;
  }

  // Most jobs do this: catch, log, carry on.
  @TrackJob('wallet-release')
  async logsItsError() {
    await Promise.resolve();
    noteJobError('the first thing');
    noteJobError('a later thing');
  }

  @TrackJob('wallet-release')
  async throws() {
    throw new Error('no database');
  }

  @Mark()
  @TrackJob('wallet-release')
  async markedAbove() {}

  @TrackJob('wallet-release')
  @Mark()
  async markedBelow() {}
}

describe('TrackJob', () => {
  let runs: JobRun[];
  beforeEach(() => {
    runs = [];
    setJobRecorder(async (run) => {
      runs.push(run);
    });
  });
  afterEach(() => setJobRecorder(null));

  it('records a run that went well and gives back its result', async () => {
    await expect(new Jobs('w').fine()).resolves.toBe('w');
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ job: 'wallet-release', error: null });
  });

  it('records an error the job caught and logged itself, the first one', async () => {
    await new Jobs().logsItsError();
    expect(runs[0].error).toBe('the first thing');
  });

  it('records what the job threw, and still throws it', async () => {
    await expect(new Jobs().throws()).rejects.toThrow('no database');
    expect(runs[0].error).toBe('no database');
  });

  it("keeps two jobs' errors apart when they run together", async () => {
    const jobs = new Jobs();
    await Promise.all([jobs.logsItsError(), jobs.fine()]);
    expect(runs.map((r) => r.error).sort()).toEqual([null, 'the first thing']);
  });

  it('just runs the job where runs are not recorded', async () => {
    setJobRecorder(null);
    await expect(new Jobs('w').fine()).resolves.toBe('w');
    expect(runs).toHaveLength(0);
  });

  it('keeps the schedule whichever decorator comes first', () => {
    for (const method of ['markedAbove', 'markedBelow'] as const) {
      expect(Reflect.getMetadata('SCHEDULE', Jobs.prototype[method])).toBe(
        'daily',
      );
    }
  });

  it('ignores errors logged outside a job', () => {
    expect(() => noteJobError('a request failed')).not.toThrow();
    expect(runs).toHaveLength(0);
  });
});

describe('errorFromLogArgs', () => {
  it('reads the words however the line was logged', () => {
    expect(errorFromLogArgs([{ context: 'X' }, 'Sweep failed'])).toBe(
      'Sweep failed',
    );
    expect(errorFromLogArgs([{ err: new Error('timed out') }])).toBe(
      'timed out',
    );
    expect(errorFromLogArgs([{ context: 'X' }])).toBe('Error with no message');
  });
});

describe('the job catalogue', () => {
  const files = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
      const path = join(dir, e.name);
      if (e.isDirectory()) return e.name === 'test' ? [] : files(path);
      return e.name.endsWith('.ts') && !e.name.endsWith('.spec.ts')
        ? [path]
        : [];
    });
  const source = files(join(__dirname, '../../..')).map((path) => ({
    path,
    text: readFileSync(path, 'utf8'),
  }));

  it('has every scheduled job tracked', () => {
    const untracked = source.flatMap(({ path, text }) => {
      const crons = text.match(/^\s*@Cron\(/gm)?.length ?? 0;
      const tracked = text.match(/^\s*@TrackJob\(/gm)?.length ?? 0;
      return crons === tracked ? [] : [path];
    });
    expect(untracked).toEqual([]);
  });

  it('lists each job once, and no job that does not exist', () => {
    const used = source.flatMap(({ text }) =>
      [...text.matchAll(/^\s*@TrackJob\('([^']+)'\)/gm)].map((m) => m[1]),
    );
    expect(used.sort()).toEqual(Object.keys(JOBS).sort());
  });
});
