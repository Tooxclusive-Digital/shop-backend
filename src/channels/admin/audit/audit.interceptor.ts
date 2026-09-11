// src/modules/audit/audit.interceptor.ts
import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Observable, tap } from 'rxjs';
import { AuditLogService } from 'src/infrastructure/audit/audit-log.service';
import { AUDIT_META_KEY } from './constant/audit.constant';

export interface AuditMeta {
  action: string;
  entity: string;
  getEntityId?: (req: any) => string;
}

/** Only mutations are auto-logged during impersonation. Logging every
 *  GET as well would bury the handful of entries that matter under the
 *  page loads that produced them. */
const MUTATING_METHODS = new Set(['POST', 'PATCH', 'PUT', 'DELETE']);

/** The route pattern ("/catalog/products/:id"), not the resolved URL, so
 *  ids don't multiply the distinct action strings in the log. */
function routePath(req: any): string {
  return (
    req.routeOptions?.url ??
    req.routerPath ??
    req.route?.path ??
    req.url ??
    'unknown'
  );
}

/**
 * A readable entity name from a route pattern, so an undecorated route still
 * files under something an owner can scan — "/catalog/products/:id" becomes
 * "Products" rather than everything landing in one bucket.
 */
function entityFromRoute(path: string): string {
  const segment = path
    .split('?')[0]
    .split('/')
    .filter((s) => s && !s.startsWith(':') && s !== 'api')
    .pop();

  if (!segment) return 'Request';
  return segment
    .split('-')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

@Injectable()
export class AuditInterceptor implements NestInterceptor {
  constructor(
    private readonly auditService: AuditLogService,
    private readonly reflector: Reflector,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<any> {
    const declared = this.reflector.get<AuditMeta>(
      AUDIT_META_KEY,
      context.getHandler(),
    );

    const req = context.switchToHttp().getRequest();

    // Support staff acting inside a merchant's account, if any. Set by
    // PrimaryGuard when the JWT carries an impersonation claim.
    const actingAdminUserId = req.user?.impersonatedBy as string | undefined;

    // Every mutation is logged, whether or not the route opted in.
    //
    // Opting in per route doesn't hold: 11 of 286 admin write routes carried
    // @Audit, so an owner asking "who changed this?" got an answer for 4% of
    // changes — and the next route someone adds would have been forgotten
    // too. Recording by default inverts that: a route has to actively
    // suppress auditing rather than remember to request it.
    //
    // @Audit is still worth having. It names the action and entity in the
    // log ("PRODUCT_UPDATED" on "Product") where the derived fallback can
    // only manage the method and route pattern.
    const isMutation = MUTATING_METHODS.has((req.method ?? '').toUpperCase());

    if (!declared && !isMutation) {
      return next.handle();
    }

    const userId = req.user?.id as string;

    // Nothing to attribute the change to — an unauthenticated route, or one
    // that runs before the guard populates the user. Logging a row with a
    // null actor is worse than not logging: it pads the trail without
    // answering who.
    if (!declared && !userId) {
      return next.handle();
    }

    // A route with no @Audit still needs an action/entity to file under.
    // Derived from the request rather than left blank so the log stays
    // queryable: "PATCH /catalog/products/:id" reads clearly enough.
    const meta: AuditMeta = declared ?? {
      action: `${(req.method ?? '').toUpperCase()} ${routePath(req)}`,
      entity: entityFromRoute(routePath(req)),
    };

    const entityId = meta.getEntityId ? meta.getEntityId(req) : undefined;
    const forwarded = req.headers['x-forwarded-for'];
    const ip = Array.isArray(forwarded)
      ? forwarded[0]
      : forwarded || req.socket?.remoteAddress || req.connection?.remoteAddress;

    return next.handle().pipe(
      tap({
        next: () => {
          this.auditService.logAction({
            action: meta.action,
            entity: meta.entity,
            userId,
            entityId,
            ipAddress: req.ip,
            actingAdminUserId,
          });
        },
        error: (err) => {
          const safeMessage =
            err?.response?.message || err?.message || 'Unknown error';
          this.auditService.logAction({
            action: `${meta.action}_FAILED`,
            entity: meta.entity,
            userId,
            entityId,
            details: safeMessage,
            ipAddress: ip,
            actingAdminUserId,
          });
        },
      }),
    );
  }
}
