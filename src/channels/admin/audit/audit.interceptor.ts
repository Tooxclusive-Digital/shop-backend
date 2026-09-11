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
import {
  createAuditContext,
  runWithAuditContext,
} from 'src/infrastructure/audit/audit-context';
import { AUDIT_META_KEY, SKIP_AUDIT_KEY } from './constant/audit.constant';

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
 * A plain-English action from the method and route.
 *
 * The audit log is read by owners, not developers: "POST
 * /Api/Taxes/:TaxId/Default" tells them nothing, where "Set default" does.
 * Verb comes from the method; a trailing non-parameter segment usually names
 * what was done ("default", "restore", "cancel") and is preferred over the
 * generic verb when present.
 */
function actionFromRequest(method: string, path: string): string {
  const segments = path
    .split('?')[0]
    .split('/')
    .filter((s) => s && s !== 'api');

  const last = segments[segments.length - 1] ?? '';
  const isAction = last && !last.startsWith(':');

  const verb =
    {
      POST: 'Created',
      PATCH: 'Updated',
      PUT: 'Updated',
      DELETE: 'Deleted',
    }[(method ?? '').toUpperCase()] ?? 'Changed';

  // "/taxes/:taxId/default" -> "Set default"; "/taxes/:taxId" -> "Updated".
  if (isAction && segments.length > 1 && segments[segments.length - 2]) {
    const prev = segments[segments.length - 2];
    if (prev.startsWith(':')) {
      return `Set ${humanise(last).toLowerCase()}`;
    }
  }

  return verb;
}

function humanise(segment: string): string {
  const words = segment.replace(/_/g, '-').split('-');
  const first = words[0] ?? '';
  return [first.charAt(0).toUpperCase() + first.slice(1), ...words.slice(1)]
    .join(' ')
    .trim();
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

    // Opted out: either the service already logs this change with better
    // detail, or it isn't a change anyone would look for.
    const skip = this.reflector.get<boolean>(
      SKIP_AUDIT_KEY,
      context.getHandler(),
    );
    if (skip && !declared) return next.handle();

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
      action: actionFromRequest(req.method, routePath(req)),
      entity: entityFromRoute(routePath(req)),
    };

    const entityId = meta.getEntityId ? meta.getEntityId(req) : undefined;
    const forwarded = req.headers['x-forwarded-for'];
    const ip = Array.isArray(forwarded)
      ? forwarded[0]
      : forwarded || req.socket?.remoteAddress || req.connection?.remoteAddress;

    // Created before the handler runs and held: these callbacks fire after
    // the async scope has exited, so reading the store from inside them
    // would find nothing.
    const auditCtx = createAuditContext();

    return runWithAuditContext(auditCtx, () =>
      next.handle().pipe(
        tap({
          next: () => {
            // A service that logged this change itself wins. Its row names the
            // entity, its id and the fields that changed; this one knows only
            // the method and path, so beside it the generic entry is noise.
            if (!declared && auditCtx.handled) return;

            this.auditService.logAction({
              action: meta.action,
              entity: meta.entity,
              userId,
              companyId: req.user?.companyId,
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
              companyId: req.user?.companyId,
              entityId,
              details: safeMessage,
              ipAddress: ip,
              actingAdminUserId,
            });
          },
        }),
      ),
    );
  }
}
