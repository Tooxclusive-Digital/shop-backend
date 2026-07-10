import { Injectable } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';

/**
 * Rate limits external API traffic per company (tenant), not per IP.
 * Must run AFTER ApiKeyGuard, which attaches companyId to the request —
 * one company's integration cannot starve another's, even behind shared
 * infrastructure or a single egress IP.
 */
@Injectable()
export class ApiKeyThrottlerGuard extends ThrottlerGuard {
  protected async getTracker(req: Record<string, any>): Promise<string> {
    return req.companyId ? `company:${req.companyId}` : (req.ip ?? 'unknown');
  }
}
