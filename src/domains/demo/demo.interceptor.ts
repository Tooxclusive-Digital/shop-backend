import {
  CallHandler,
  ExecutionContext,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { Observable } from 'rxjs';
import { CacheService } from 'src/infrastructure/cache/cache.service';
import { DemoPolicyService } from './demo-policy.service';
import { runInDemo } from './demo-context';
import { DEMO_ZURI_PER_HOUR, demoLockFor } from './demo-rules';

/**
 * Applies the public demo's rules to every request (docs/demo/plan.md).
 *
 * Runs after the guards, so the company is known: from the signed-in user
 * on admin routes, or from the store address on storefront routes
 * (StorefrontGuard sets req.companyId). For the demo company it:
 * - refuses locked actions (demo-rules.ts) with a friendly 403;
 * - limits Zuri questions per visitor;
 * - runs the handler inside the demo context, so email, SMS and payment
 *   senders skip the outside world (demo-context.ts).
 *
 * Every other company passes straight through.
 */
/**
 * A demo refusal in both shapes the admin reads errors from: the message
 * at the top level (getApiErrorMessage) and under `error`
 * (extractErrorMessage), so every screen shows it rather than a generic
 * "unexpected server error".
 */
function demoError(
  code: string,
  message: string,
  extra: Record<string, unknown> = {},
) {
  return { code, message, ...extra, error: { code, message } };
}

/** "Adding stores" → "adding stores", leaving "API keys" alone. */
function lowerFirst(text: string): string {
  return /^[A-Z][a-z]/.test(text)
    ? text[0].toLowerCase() + text.slice(1)
    : text;
}

@Injectable()
export class DemoInterceptor implements NestInterceptor {
  constructor(
    private readonly policy: DemoPolicyService,
    private readonly cache: CacheService,
  ) {}

  async intercept(
    context: ExecutionContext,
    next: CallHandler,
  ): Promise<Observable<unknown>> {
    if (context.getType() !== 'http') return next.handle();
    const req = context.switchToHttp().getRequest();
    const companyId: string | undefined = req.user?.companyId ?? req.companyId;
    if (!companyId || !(await this.policy.isPublicDemo(companyId))) {
      return next.handle();
    }

    const method: string = req.method ?? 'GET';
    const path: string = req.url ?? req.raw?.url ?? '';

    // Only the dashboard's own actions are locked; a shopper on the demo
    // website can do everything a shopper can.
    if (req.user) {
      const locked = demoLockFor(method, path, req.body);
      if (locked) {
        throw new ForbiddenException(
          demoError(
            'DEMO_LOCKED',
            `Locked in the demo: ${lowerFirst(locked.what)}. Start your own free store to try it.`,
            { what: locked.what },
          ),
        );
      }
    }

    if (
      method === 'POST' &&
      /^\/api\/admin\/assistant\//.test(path.split('?')[0])
    ) {
      const hour = new Date().toISOString().slice(0, 13);
      const key = `demo:zuri:${req.ip}:${hour}`;
      const used = Number((await this.cache.get<number>(key)) ?? 0);
      if (used >= DEMO_ZURI_PER_HOUR) {
        throw new HttpException(
          demoError(
            'DEMO_ZURI_LIMIT',
            "That's all the Zuri questions for the demo this hour. Start your own free store for unlimited questions.",
          ),
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
      await this.cache.set(key, used + 1, { ttlSeconds: 3600 });
    }

    // Subscribing inside the demo context makes the handler (which runs on
    // subscription) and everything it awaits see it.
    return new Observable((subscriber) =>
      runInDemo(companyId, () => next.handle().subscribe(subscriber)),
    );
  }
}
