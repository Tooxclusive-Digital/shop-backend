// src/common/interceptor/response.interceptor.ts
import {
  Injectable,
  NestInterceptor,
  ExecutionContext,
  CallHandler,
  HttpStatus,
  HttpException,
  BadRequestException,
  NotFoundException,
  ForbiddenException,
  ConflictException,
} from '@nestjs/common';
import { Observable, throwError } from 'rxjs';
import { map, catchError } from 'rxjs/operators';
import { CustomHttpExceptionResponse } from './http-exception-response.interface';
import { Request } from 'express';
import { PinoLogger } from 'nestjs-pino';

const isProd = process.env.NODE_ENV === 'production';

@Injectable()
export class ResponseInterceptor implements NestInterceptor {
  constructor(private readonly logger: PinoLogger) {
    this.logger.setContext(ResponseInterceptor.name);
  }

  intercept(context: ExecutionContext, next: CallHandler): Observable<any> {
    const ctx = context.switchToHttp();
    const request = ctx.getRequest<Request>();

    return next.handle().pipe(
      map((data) => ({ status: 'success', data })),
      catchError((err) => {
        // map known 4xx
        if (
          err instanceof BadRequestException ||
          err instanceof NotFoundException ||
          err instanceof ForbiddenException ||
          err instanceof ConflictException
        ) {
          const errorMessage = err.getResponse();
          const statusCode = err.getStatus();

          const message =
            typeof errorMessage === 'string'
              ? errorMessage
              : ((errorMessage as any)?.message ?? err.message);
          const code =
            typeof errorMessage === 'object'
              ? (errorMessage as any)?.code
              : undefined;
          // Any other fields the thrown exception's response object
          // carried (quota, current, limit, currentPlan, feature,
          // requiredPlan, ...) — previously silently dropped here, so a
          // structured error like QUOTA_LIMIT/PLAN_LIMIT never actually
          // reached the frontend as anything but a plain message string.
          const extra =
            typeof errorMessage === 'object' && errorMessage !== null
              ? Object.fromEntries(
                  Object.entries(
                    errorMessage as Record<string, unknown>,
                  ).filter(([key]) => key !== 'message' && key !== 'code'),
                )
              : undefined;

          // log as warn for 4xx
          this.logWithPino('warn', request, statusCode, message, err);

          return throwError(
            () =>
              new HttpException(
                this.getErrorResponse(statusCode, message, code, extra),
                statusCode,
              ),
          );
        }

        // everything else -> 5xx (or the exception's own HTTP status, if any)
        const status =
          err instanceof HttpException
            ? err.getStatus()
            : HttpStatus.INTERNAL_SERVER_ERROR;
        const message = err?.message || 'Internal server error';
        const responseBody =
          err instanceof HttpException ? err.getResponse() : undefined;
        const code =
          typeof responseBody === 'object'
            ? (responseBody as any)?.code
            : undefined;
        const extra =
          typeof responseBody === 'object' && responseBody !== null
            ? Object.fromEntries(
                Object.entries(responseBody as Record<string, unknown>).filter(
                  ([key]) => key !== 'message' && key !== 'code',
                ),
              )
            : undefined;

        const errorResponse = this.getErrorResponse(
          status,
          message,
          code,
          extra,
        );

        // structured log with correlation id
        this.logWithPino(
          status >= 500 ? 'error' : 'warn',
          request,
          status,
          message,
          err,
        );

        return throwError(() => new HttpException(errorResponse, status));
      }),
    );
  }

  private getErrorResponse = (
    status: HttpStatus,
    errorMessage: string,
    code?: string,
    extra?: Record<string, unknown>,
  ): CustomHttpExceptionResponse => ({
    status: 'error',
    error: {
      message: errorMessage,
      ...(code ? { code } : {}),
      ...(extra ?? {}),
    },
  });

  private logWithPino(
    level: 'error' | 'warn',
    req: Request,
    status: number,
    message: string,
    exception: unknown,
  ) {
    const payload = {
      status,
      req: {
        id: (req as any).id, // set by pinoHttp.genReqId
        method: req.method,
        url: req.url,
        headers: {
          host: req.headers?.host,
          origin: req.headers?.origin,
        },
        remoteAddress: req.socket?.remoteAddress,
      },
      // The API is bearer-only, so the old Authentication-cookie check
      // said "Anonymous" for everyone.
      user: (req as any).user
        ? {
            id: (req as any).user.id,
            companyId: (req as any).user.companyId,
          }
        : 'Anonymous',
      error:
        exception instanceof Error
          ? {
              name: exception.name,
              message: exception.message,
              ...(isProd ? {} : { stack: exception.stack }),
            }
          : exception,
    };

    if (level === 'error') {
      this.logger.error(payload, 'HTTP error');
    } else {
      this.logger.warn(payload, 'HTTP client error');
    }
  }
}
