import { ServiceUnavailableException } from '@nestjs/common';
import { CentahrIdempotencyService } from '../centahr-idempotency.service';
import { alreadyElsewhere, personNotFound } from '../centahr.errors';

/** A db whose select finds `seen` (or nothing) and records inserts. */
function fakeDb(seen: unknown = null) {
  const inserted: any[] = [];
  const chain: any = {};
  for (const m of ['select', 'from', 'where', 'limit']) chain[m] = () => chain;
  chain.execute = async () => (seen ? [seen] : []);
  return {
    inserted,
    db: {
      select: () => chain,
      insert: () => ({
        values: (v: any) => {
          inserted.push(v);
          return { onConflictDoNothing: () => ({ execute: async () => [] }) };
        },
      }),
    } as any,
  };
}

describe('CentahrIdempotencyService', () => {
  const scope = { companyId: 'co', clientId: 'centahr' };

  it('does the work once and keeps the answer', async () => {
    const { db, inserted } = fakeDb();
    const work = jest.fn(async () => ({ status: 200, body: { ok: 1 } }));
    const answer = await new CentahrIdempotencyService(db).run(
      scope,
      'k1',
      'POST /staff',
      work,
    );
    expect(answer).toEqual({ status: 200, body: { ok: 1 } });
    expect(work).toHaveBeenCalledTimes(1);
    expect(inserted[0]).toMatchObject({
      companyId: 'co',
      key: 'k1',
      request: 'POST /staff',
      status: 200,
    });
  });

  it('gives a repeated key its first answer without the work', async () => {
    const { db } = fakeDb({
      request: 'POST /staff',
      status: 409,
      body: { error: { code: 'already_elsewhere', message: 'x' } },
    });
    const work = jest.fn();
    const answer = await new CentahrIdempotencyService(db).run(
      scope,
      'k1',
      'POST /staff',
      work,
    );
    expect(work).not.toHaveBeenCalled();
    expect(answer.status).toBe(409);
  });

  it('refuses a key used for a different change', async () => {
    const { db } = fakeDb({ request: 'POST /links', status: 200, body: {} });
    const answer = await new CentahrIdempotencyService(db).run(
      scope,
      'k1',
      'POST /staff',
      jest.fn(),
    );
    expect(answer.status).toBe(422);
  });

  it('keeps errors CentaHR won’t retry, as their own answers', async () => {
    const { db, inserted } = fakeDb();
    const service = new CentahrIdempotencyService(db);
    const elsewhere = await service.run(scope, 'a', 'POST /staff', async () => {
      throw alreadyElsewhere('ada@x.test');
    });
    expect(elsewhere).toEqual({
      status: 409,
      body: {
        error: {
          code: 'already_elsewhere',
          message: 'ada@x.test already uses SalesCenta at another company.',
        },
      },
    });
    const gone = await service.run(scope, 'b', 'PATCH /staff/u', async () => {
      throw personNotFound();
    });
    expect(gone.status).toBe(404);
    expect(inserted).toHaveLength(2);
  });

  it('never keeps an error that should be tried again', async () => {
    const { db, inserted } = fakeDb();
    await expect(
      new CentahrIdempotencyService(db).run(scope, 'k', 'POST /staff', () => {
        throw new ServiceUnavailableException('down');
      }),
    ).rejects.toThrow('down');
    expect(inserted).toHaveLength(0);
  });

  it('runs a write that came without a key, keeping nothing', async () => {
    const { db, inserted } = fakeDb();
    const answer = await new CentahrIdempotencyService(db).run(
      scope,
      undefined,
      'POST /links',
      async () => ({ status: 200, body: {} }),
    );
    expect(answer.status).toBe(200);
    expect(inserted).toHaveLength(0);
  });
});
