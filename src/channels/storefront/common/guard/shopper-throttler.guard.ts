import { Injectable } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';

/**
 * Rate limits for shoppers. The storefront calls the API from its own
 * server, so every shopper arrives from the same address: on its own that
 * would make one limit for all of them. The storefront passes the
 * shopper's address as X-Shopper-IP, and the limit counts per shopper
 * behind each caller.
 *
 * A caller can send any X-Shopper-IP, so this slows guessing rather than
 * stopping a determined one; what makes tracking numbers safe is their
 * size (31^8, see tracking-code.ts).
 */
@Injectable()
export class ShopperThrottlerGuard extends ThrottlerGuard {
  protected async getTracker(req: Record<string, any>): Promise<string> {
    const header = req.headers?.['x-shopper-ip'];
    const shopper = (Array.isArray(header) ? header[0] : (header ?? ''))
      .toString()
      .trim()
      .slice(0, 64);
    return `${req.ip ?? ''}|${shopper}`;
  }
}
