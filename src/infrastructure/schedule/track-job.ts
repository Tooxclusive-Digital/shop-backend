import { AsyncLocalStorage } from 'node:async_hooks';
import type { JobKey } from './job-catalogue';

export type JobRun = {
  job: JobKey;
  finishedAt: Date;
  durationMs: number;
  /** The first error it threw or logged; null when it went well. */
  error: string | null;
};

type Recorder = (run: JobRun) => Promise<void>;

const MAX_ERROR = 500;

const current = new AsyncLocalStorage<{ error: string | null }>();
// Set once by JobRunsService where scheduled jobs run; until then (tests,
// local servers) a tracked job just runs.
let recorder: Recorder | null = null;

export function setJobRecorder(fn: Recorder | null) {
  recorder = fn;
}

const messageOf = (err: unknown) =>
  (err instanceof Error ? err.message : String(err)).slice(0, MAX_ERROR);

/**
 * Called by the logger for every error line. Most jobs catch their own
 * errors and log them, so without this they would all look fine.
 */
export function noteJobError(err: unknown) {
  const run = current.getStore();
  if (run && run.error === null) run.error = messageOf(err);
}

/** The words of a logged error, from the arguments pino was given. */
export function errorFromLogArgs(args: readonly unknown[]): string {
  const text = args.find((a) => typeof a === 'string');
  if (typeof text === 'string') return text;
  const first = args[0] as { err?: unknown; message?: unknown } | undefined;
  if (first?.err) return messageOf(first.err);
  if (typeof first?.message === 'string') return first.message;
  return 'Error with no message';
}

/**
 * Records how each run of a scheduled job went, for the support app's
 * Health page. Goes with @Cron on the method. What the job throws is
 * thrown on, as before.
 */
export function TrackJob(job: JobKey): MethodDecorator {
  return (_target, _name, descriptor: PropertyDescriptor) => {
    const original = descriptor.value as (...args: unknown[]) => unknown;

    const tracked = function (this: unknown, ...args: unknown[]) {
      const record = recorder;
      if (!record) return original.apply(this, args);

      return current.run({ error: null }, async () => {
        const startedAt = Date.now();
        try {
          return await original.apply(this, args);
        } catch (err) {
          noteJobError(err);
          throw err;
        } finally {
          await record({
            job,
            finishedAt: new Date(),
            durationMs: Date.now() - startedAt,
            error: current.getStore()?.error ?? null,
          });
        }
      });
    };

    // @Cron leaves its schedule on the function itself. Carry it over, so
    // the job still runs whichever of the two decorators comes first.
    for (const key of Reflect.getMetadataKeys(original)) {
      Reflect.defineMetadata(key, Reflect.getMetadata(key, original), tracked);
    }
    descriptor.value = tracked;
    return descriptor;
  };
}
