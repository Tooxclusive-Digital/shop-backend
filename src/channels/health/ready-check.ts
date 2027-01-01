import { ServiceUnavailableException } from '@nestjs/common';

export type Part = 'ok' | 'down';
export interface Parts {
  database: Part;
  redis: Part;
}

const GIVE_UP_MS = 4_000;
const REUSE_MS = 5_000;

/**
 * Asks each thing the API can't work without, and says which didn't answer.
 * The reasons stay out of the reply, since anyone can read it. An answer is
 * reused for 5 seconds, so calling this a lot can't load the database.
 */
export class ReadyCheck {
  private last?: { at: number; parts: Promise<Parts> };

  constructor(
    private readonly database: () => Promise<unknown>,
    private readonly redis: () => Promise<unknown>,
    private readonly giveUpMs = GIVE_UP_MS,
  ) {}

  /** What's working. Throws a 503 when anything isn't. */
  async answer(): Promise<Parts> {
    if (!this.last || Date.now() - this.last.at > REUSE_MS) {
      this.last = { at: Date.now(), parts: this.ask() };
    }
    const parts = await this.last.parts;
    if (parts.database === 'down' || parts.redis === 'down') {
      throw new ServiceUnavailableException(parts);
    }
    return parts;
  }

  private async ask(): Promise<Parts> {
    const [database, redis] = await Promise.all([
      this.within(this.database),
      this.within(this.redis),
    ]);
    return { database, redis };
  }

  private async within(ask: () => Promise<unknown>): Promise<Part> {
    let timer: NodeJS.Timeout | undefined;
    const tooLong = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error('no answer')), this.giveUpMs);
    });
    try {
      await Promise.race([ask(), tooLong]);
      return 'ok';
    } catch {
      return 'down';
    } finally {
      clearTimeout(timer);
    }
  }
}

/**
 * Writes a value and reads it back. A failed read alone would pass, because
 * the cache answers "nothing stored" when Redis is away.
 */
export async function askRedis(cache: {
  get(key: string): Promise<unknown>;
  set(
    key: string,
    value: string,
    options: { ttlSeconds: number },
  ): Promise<unknown>;
}) {
  const key = 'health:ready';
  const sent = `${Date.now()}-${Math.random()}`;
  await cache.set(key, sent, { ttlSeconds: 60 });
  // Another server can write between the two, so any value will do.
  if (!(await cache.get(key))) throw new Error('nothing came back');
}
