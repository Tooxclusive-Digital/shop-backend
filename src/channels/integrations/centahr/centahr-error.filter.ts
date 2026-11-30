import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  Logger,
} from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { errorBody } from 'src/domains/integration/centahr/centahr.errors';

/**
 * Every error on CentaHR's routes as `{ error: { code, message } }`, with
 * the status CentaHR acts on (phase-2-api.md):
 * - a bad field (Nest's 400) is 422 invalid_value, which isn't retried;
 * - 401 is connection_revoked, 404 not_found;
 * - anything unexpected is 500, which CentaHR retries.
 */
@Catch()
export class CentahrErrorFilter implements ExceptionFilter {
  private readonly logger = new Logger(CentahrErrorFilter.name);

  catch(exception: unknown, host: ArgumentsHost) {
    const reply = host.switchToHttp().getResponse<FastifyReply>();

    if (!(exception instanceof HttpException)) {
      this.logger.error(
        `[CentaHR] ${(exception as any)?.message ?? exception}`,
        (exception as any)?.stack,
      );
      return reply.status(500).send({
        error: {
          code: 'server_error',
          message: 'Something went wrong on SalesCenta. It will be retried.',
        },
      });
    }

    const status = exception.getStatus();
    const body = errorBody(exception);
    if (body.error.code !== 'error') {
      return reply.status(status).send(body);
    }
    const message = body.error.message;
    switch (status) {
      case 400:
      case 422:
        return reply
          .status(422)
          .send({ error: { code: 'invalid_value', message } });
      case 401:
        return reply.status(401).send({
          error: { code: 'connection_revoked', message },
        });
      case 404:
        return reply
          .status(404)
          .send({ error: { code: 'not_found', message } });
      case 429:
        return reply
          .status(429)
          .send({ error: { code: 'rate_limited', message } });
      default:
        if (status >= 500) {
          this.logger.error(`[CentaHR] ${message}`);
        }
        return reply.status(status).send({ error: { code: 'error', message } });
    }
  }
}
