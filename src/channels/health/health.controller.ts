import { Controller, Get, Header, Inject } from '@nestjs/common';
import type { Pool } from 'pg';
import { CacheService } from 'src/infrastructure/cache/cache.service';
import { PG_POOL } from 'src/infrastructure/drizzle/drizzle.module';
import { ReadyCheck, askRedis } from './ready-check';

/**
 * GET /api: a plain 200. The Expo app and the POS app check they're online
 * by fetching the API's root every 30 seconds per device, and nothing
 * answered there, so every check logged a 404 (any response counts as
 * online to them, so they worked, but the 404s buried real ones). Left out
 * of the request logs (logger.module.ts).
 */
@Controller()
export class HealthController {
  private readonly check: ReadyCheck;

  constructor(@Inject(PG_POOL) pool: Pool, cache: CacheService) {
    this.check = new ReadyCheck(
      () => pool.query('SELECT 1'),
      () => askRedis(cache),
    );
  }

  @Get()
  ok() {
    return { ok: true };
  }

  /**
   * GET /api/health/ready: a 200 only when the database and Redis answer
   * too, for uptime monitoring. GET /api stays as it is: it's what the apps
   * call to see if they're online, and it should say yes through a database
   * fault.
   */
  @Get('health/ready')
  @Header('Cache-Control', 'no-store')
  ready() {
    return this.check.answer();
  }
}
