import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  HttpException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { CustomHttpExceptionResponse } from 'src/infrastructure/interceptor/http-exception-response.interface';
import { PrimaryGuard } from './primary.guard';
import { AuthenticatedRequest } from '../types/custom-request.interface'; // Import the custom type
import * as fs from 'fs';

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly jwtGuard: PrimaryGuard,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request: AuthenticatedRequest = context
      .switchToHttp()
      .getRequest<AuthenticatedRequest>();

    try {
      const isAuthenticated = await this.jwtGuard.canActivate(context);
      if (!isAuthenticated) return false;
    } catch (error: any) {
      // Not logged here: the request log already records the 401, and an
      // error line per missing or expired token buried real errors.

      // A revoked or expired support-access grant arrives here as a
      // ForbiddenException. It must stay a 403: the admin client retries
      // on 401 after refreshing, and a token refresh can never revive a
      // grant the merchant has ended — so a 401 would loop forever
      // instead of surfacing "this session is over" once.
      if (error instanceof ForbiddenException) {
        this.handleForbidden(request, error.message);
      }

      this.handleUnauthorized(request, error.message);
    }

    const user = request.user;
    if (!user) {
      this.handleUnauthorized(request, 'User does not exist');
    }

    // For the request log (logger.module.ts customProps), which reads the
    // raw request: who this is, including when a permission check below
    // turns them away.
    const raw = (request as any).raw ?? request;
    if (user) raw.logUser = { id: user.id, companyId: user.companyId };

    // Check permissions from metadata: a route's own list, or its
    // controller's when it has none.
    const requiredPermissions =
      this.reflector.getAllAndOverride<string[]>('permissions', [
        context.getHandler(),
        context.getClass(),
      ]) || [];

    if (requiredPermissions.length > 0) {
      const hasPermission = requiredPermissions.every((perm) =>
        user?.permissions.includes(perm),
      );

      if (!hasPermission) {
        this.handleForbidden(
          request,
          `You don't have permission to perform this action.`,
        );
      }
    }

    // Check company role from metadata — @SetMetadata('roles', ['owner'])
    // previously had no consumer (this codebase's actual "role" for a user
    // is the company_roles.name string set on request.user by
    // PrimaryGuard/JwtStrategy, not a fixed 'super_admin' concept), so this
    // was silently unenforced everywhere it was applied.
    const requiredRoles =
      this.reflector.getAllAndOverride<string[]>('roles', [
        context.getHandler(),
        context.getClass(),
      ]) || [];

    if (requiredRoles.length > 0) {
      const hasRole = !!user?.role && requiredRoles.includes(user.role);

      if (!hasRole) {
        this.handleForbidden(
          request,
          `You don't have permission to perform this action.`,
        );
      }
    }

    return true;
  }

  // Actual auth failures (no/invalid token, no user) — 401. The frontend
  // treats 401 as "token expired" and auto-retries after a refresh, so this
  // must stay reserved for cases a token refresh could plausibly fix.
  private handleUnauthorized(request: AuthenticatedRequest, error: any): void {
    const errorResponse: CustomHttpExceptionResponse = {
      status: 'error',
      error: { message: error },
    };

    const errorLog = this.logError(errorResponse, request);
    this.writeErrorLogToFile(errorLog);
    throw new HttpException(errorResponse, 401);
  }

  // Authenticated but not allowed (missing permission/role) — 403. This
  // must NOT be 401: a valid, freshly-refreshed token will never gain a
  // permission it doesn't have, so treating this like an expired token
  // sends the frontend into an infinite refresh-and-retry loop instead of
  // surfacing "you don't have access" once.
  private handleForbidden(request: AuthenticatedRequest, error: any): void {
    const errorResponse: CustomHttpExceptionResponse = {
      status: 'error',
      error: { message: error },
    };

    const errorLog = this.logError(errorResponse, request);
    this.writeErrorLogToFile(errorLog);
    throw new HttpException(errorResponse, 403);
  }

  private logError(
    errorResponse: CustomHttpExceptionResponse,
    request: AuthenticatedRequest,
  ): string {
    return `URL: '${request.url}'\nMethod: ${request.method}\nTimestamp: '${new Date().toISOString()}'\nError Message: ${errorResponse.error.message}\n\n`;
  }

  private writeErrorLogToFile(errorLog: string): void {
    fs.appendFile('error.log', errorLog, (err) => {
      if (err) console.error('Failed to write error log:', err);
    });
  }
}
