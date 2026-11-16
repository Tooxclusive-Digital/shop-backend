import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { Observable } from 'rxjs';
import { APP_VERSION_HEADER, runWithAppVersion } from './app-version';

/** Longer than any real version; the rest of a longer header is dropped. */
const MAX_LENGTH = 32;

/** The header's value, or undefined when it's missing or blank. */
export function appVersionFrom(
  header: string | string[] | undefined,
): string | undefined {
  const value = (Array.isArray(header) ? header[0] : header)?.trim();
  return value ? value.slice(0, MAX_LENGTH) : undefined;
}

/**
 * Makes a request's X-App-Version readable wherever it's handled
 * (requestAppVersion, isLegacyApp), without passing it down.
 */
@Injectable()
export class AppVersionInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') return next.handle();
    const req = context.switchToHttp().getRequest();
    const appVersion = appVersionFrom(req.headers?.[APP_VERSION_HEADER]);
    if (!appVersion) return next.handle();

    // Subscribing inside the context makes the handler (which runs on
    // subscription) and everything it awaits see it.
    return new Observable((subscriber) =>
      runWithAppVersion(appVersion, () => next.handle().subscribe(subscriber)),
    );
  }
}
