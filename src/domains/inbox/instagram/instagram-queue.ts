import { createHash } from 'node:crypto';
import type { Queue } from 'bullmq';
import type { InstagramBatch, InstagramEvent } from './instagram-events';

/**
 * Everything Instagram that shouldn't keep someone waiting: what Meta sent
 * us, what we send, and the files that came with a message.
 */
export const INSTAGRAM_QUEUE = 'instagramQueue';

export type InstagramJobs = {
  /** Messages from one webhook call, for one account. */
  inbound: InstagramBatch;
  /** A message sent from the account, looked at again after a moment. */
  echo: { accountId: string; event: InstagramEvent; receivedAt: string };
  /** Send what's waiting to go in this chat. */
  send: { conversationId: string };
  /** Copy a message's photos and voice notes to our own storage. */
  media: { messageId: string };
  /** Look up who the customer is. */
  contact: { conversationId: string };
};

const RETRIES: Record<keyof InstagramJobs, { attempts: number; ms: number }> = {
  inbound: { attempts: 6, ms: 2000 },
  echo: { attempts: 5, ms: 2000 },
  // About two and a half minutes in all.
  send: { attempts: 6, ms: 5000 },
  media: { attempts: 4, ms: 3000 },
  contact: { attempts: 3, ms: 3000 },
};

export function addInstagramJob<K extends keyof InstagramJobs>(
  queue: Queue,
  name: K,
  data: InstagramJobs[K],
  opts: { jobId?: string; delay?: number; keepFor?: number } = {},
) {
  const retry = RETRIES[name];
  return queue.add(name, data, {
    ...(opts.jobId ? { jobId: opts.jobId } : {}),
    ...(opts.delay ? { delay: opts.delay } : {}),
    attempts: retry.attempts,
    backoff: { type: 'exponential', delay: retry.ms },
    removeOnComplete: opts.keepFor ? { age: opts.keepFor } : true,
    removeOnFail: 100,
  });
}

/** Meta's message ids, short and safe to name a job after. */
export const shortId = (externalId: string) =>
  createHash('sha256').update(externalId).digest('hex').slice(0, 32);

/** The queue's own Redis connection, for locks and short-lived marks. */
export type QueueRedis = {
  set(...args: Array<string | number>): Promise<string | null>;
  get(key: string): Promise<string | null>;
  del(key: string): Promise<number>;
};
export const redisOf = async (queue: Queue) =>
  (await queue.client) as unknown as QueueRedis;

const sentKey = (externalId: string) => `instagram:sent:${shortId(externalId)}`;
// Longer than Meta keeps trying to tell us about a message.
const SENT_SECONDS = 2 * 24 * 60 * 60;

/** Notes a message we sent, to know its echo when Meta sends it back. */
export async function rememberSent(queue: Queue, externalId: string) {
  await (
    await redisOf(queue)
  ).set(sentKey(externalId), '1', 'EX', SENT_SECONDS);
}

export async function wasSentByUs(queue: Queue, externalId: string) {
  return (await (await redisOf(queue)).get(sentKey(externalId))) !== null;
}
