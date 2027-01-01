import { ServiceUnavailableException } from '@nestjs/common';
import { ReadyCheck, askRedis } from './ready-check';

const fine = () => Promise.resolve();
const broken = () => Promise.reject(new Error('password wrong for user app'));
const silent = () => new Promise<void>(() => {});

const failure = async (check: ReadyCheck) => {
  const error = await check.answer().then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(ServiceUnavailableException);
  return (error as ServiceUnavailableException).getResponse();
};

describe('ReadyCheck', () => {
  it('answers when everything does', async () => {
    await expect(new ReadyCheck(fine, fine).answer()).resolves.toEqual({
      database: 'ok',
      redis: 'ok',
    });
  });

  it('is a 503 that names the broken part and never says why', async () => {
    expect(await failure(new ReadyCheck(broken, fine))).toEqual({
      database: 'down',
      redis: 'ok',
    });
    expect(await failure(new ReadyCheck(fine, broken))).toEqual({
      database: 'ok',
      redis: 'down',
    });
  });

  it('gives up on a part that never answers', async () => {
    expect(await failure(new ReadyCheck(silent, fine, 10))).toEqual({
      database: 'down',
      redis: 'ok',
    });
  });

  it('asks once for calls close together', async () => {
    const database = jest.fn(fine);
    const check = new ReadyCheck(database, fine);
    await Promise.all([check.answer(), check.answer()]);
    await check.answer();
    expect(database).toHaveBeenCalledTimes(1);
  });

  it('asks again once the answer is old', async () => {
    jest.useFakeTimers();
    try {
      const database = jest.fn(fine);
      const check = new ReadyCheck(database, fine);
      await check.answer();
      jest.advanceTimersByTime(5_001);
      await check.answer();
      expect(database).toHaveBeenCalledTimes(2);
    } finally {
      jest.useRealTimers();
    }
  });
});

describe('askRedis', () => {
  it('passes when the value comes back', async () => {
    const kept = new Map<string, unknown>();
    await expect(
      askRedis({
        get: (key) => Promise.resolve(kept.get(key)),
        set: (key, value) => Promise.resolve(kept.set(key, value)),
      }),
    ).resolves.toBeUndefined();
  });

  it('fails when Redis is away, which the cache reports as nothing stored', async () => {
    await expect(
      askRedis({
        get: () => Promise.resolve(undefined),
        set: () => Promise.resolve(undefined),
      }),
    ).rejects.toThrow();
  });
});
