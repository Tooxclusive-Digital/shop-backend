import { HttpException, Inject, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { TrackJob } from 'src/infrastructure/schedule/track-job';
import { and, eq, lt } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { integrationIdempotencyKeys } from 'src/infrastructure/drizzle/schema';
import { errorBody, invalidValue } from './centahr.errors';

export type Answer = { status: number; body: unknown };

const KEEP_DAYS = 45;

/**
 * Every write CentaHR sends carries an Idempotency-Key: the ID of that
 * change in its outbox, resent with every retry. The first answer is kept
 * with its status, and a repeat gets it back without the work being done
 * again. Keys belong to the company, not the connection key, because a
 * change held while the owner reconnects comes back under the new key.
 *
 * Answers CentaHR won't retry are kept, errors included (409, 403, 422,
 * 404). A 5xx or 429 isn't: the retry should try the work again.
 */
@Injectable()
export class CentahrIdempotencyService {
  private readonly logger = new Logger(CentahrIdempotencyService.name);

  constructor(@Inject(DRIZZLE) private readonly db: db) {}

  async run(
    scope: { companyId: string; clientId: string },
    key: string | undefined,
    request: string,
    work: () => Promise<Answer>,
  ): Promise<Answer> {
    const k = key?.trim();
    if (!k) return this.settle(work);
    if (k.length > 100) {
      return {
        status: 422,
        body: errorBody(invalidValue('The Idempotency-Key is too long.')),
      };
    }

    const [seen] = await this.db
      .select({
        request: integrationIdempotencyKeys.request,
        status: integrationIdempotencyKeys.status,
        body: integrationIdempotencyKeys.body,
      })
      .from(integrationIdempotencyKeys)
      .where(
        and(
          eq(integrationIdempotencyKeys.companyId, scope.companyId),
          eq(integrationIdempotencyKeys.clientId, scope.clientId),
          eq(integrationIdempotencyKeys.key, k),
        ),
      )
      .limit(1)
      .execute();
    if (seen) {
      if (seen.request !== request) {
        return {
          status: 422,
          body: errorBody(
            invalidValue(
              'That Idempotency-Key was already used for a different change.',
            ),
          ),
        };
      }
      return { status: seen.status, body: seen.body };
    }

    const answer = await this.settle(work);
    await this.db
      .insert(integrationIdempotencyKeys)
      .values({
        companyId: scope.companyId,
        clientId: scope.clientId,
        key: k,
        request,
        status: answer.status,
        body: answer.body as any,
      })
      .onConflictDoNothing()
      .execute();
    return answer;
  }

  /**
   * The work's answer, or the answer for an error CentaHR won't retry.
   * Anything it would retry is thrown on, to be answered fresh next time.
   */
  private async settle(work: () => Promise<Answer>): Promise<Answer> {
    try {
      return await work();
    } catch (err) {
      if (err instanceof HttpException) {
        const status = err.getStatus();
        const final = status >= 400 && status < 500 && status !== 429;
        if (final) {
          // A plain 400 (a bad field) is a 422 to CentaHR, as the
          // channel's filter answers it.
          return status === 400
            ? {
                status: 422,
                body: errorBody(invalidValue(errorBody(err).error.message)),
              }
            : { status, body: errorBody(err) };
        }
      }
      throw err;
    }
  }

  /** Kept 45 days: CentaHR may hold a change for 30. */
  @Cron('30 3 * * *', {
    name: 'centahr-idempotency-cleanup',
    timeZone: 'Africa/Lagos',
  })
  @TrackJob('centahr-keys')
  async cleanUp() {
    try {
      await this.db
        .delete(integrationIdempotencyKeys)
        .where(
          lt(
            integrationIdempotencyKeys.createdAt,
            new Date(Date.now() - KEEP_DAYS * 24 * 60 * 60 * 1000),
          ),
        )
        .execute();
    } catch (err: any) {
      this.logger.error(`[CentaHR] key clean-up failed: ${err?.message}`);
    }
  }
}
