import { Controller, Get } from '@nestjs/common';

/**
 * GET /api: a plain 200. The Expo app and the POS app check they're online
 * by fetching the API's root every 30 seconds per device, and nothing
 * answered there, so every check logged a 404 (any response counts as
 * online to them, so they worked, but the 404s buried real ones). Left out
 * of the request logs (logger.module.ts).
 */
@Controller()
export class HealthController {
  @Get()
  ok() {
    return { ok: true };
  }
}
