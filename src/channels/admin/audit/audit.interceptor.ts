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

    // Two reasons to log:
    //   1. The route opted in with @Audit — the existing behaviour.
    //   2. Someone from support is acting in a merchant's account, in
    //      which case EVERY mutating request is recorded whether or not
    //      the route opted in. Full CRUD by a third party is only
    //      defensible if there is a complete record of it, and only a
    //      handful of routes carry @Audit today.
    const isMutation = MUTATING_METHODS.has((req.method ?? '').toUpperCase());
    const logBecauseImpersonated = !!actingAdminUserId && isMutation;

    if (!declared && !logBecauseImpersonated) {
      return next.handle();
    }

    // A route with no @Audit still needs an action/entity to file under.
    // Derived from the request rather than left blank so the log stays
    // queryable: "PATCH /catalog/products/:id" reads clearly enough in a
    // session summary.
    const meta: AuditMeta = declared ?? {
      action: `${(req.method ?? '').toUpperCase()} ${routePath(req)}`,
      entity: 'Impersonated Request',
    };

    const userId = req.user?.id as string;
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
