import {
  BadRequestException,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { CentahrErrorFilter } from '../centahr-error.filter';
import { ownerProtected } from 'src/domains/integration/centahr/centahr.errors';

/**
 * CentaHR acts on the status: 401 holds every change, 404 ends a link,
 * 4xx fails one change, anything else is retried. These are the codes
 * each kind of error must come back as.
 */
function answer(exception: unknown) {
  const sent: { status?: number; body?: any } = {};
  const reply: any = {
    status: (s: number) => {
      sent.status = s;
      return reply;
    },
    send: (b: any) => {
      sent.body = b;
      return reply;
    },
  };
  const host: any = { switchToHttp: () => ({ getResponse: () => reply }) };
  new CentahrErrorFilter().catch(exception, host);
  return sent;
}

describe('CentahrErrorFilter', () => {
  it('turns a bad field into 422 invalid_value, which is not retried', () => {
    const sent = answer(
      new BadRequestException(['email: email must be an email']),
    );
    expect(sent.status).toBe(422);
    expect(sent.body).toEqual({
      error: {
        code: 'invalid_value',
        message: 'email: email must be an email',
      },
    });
  });

  it('keeps a contract error as it was thrown', () => {
    const sent = answer(ownerProtected());
    expect(sent.status).toBe(403);
    expect(sent.body.error.code).toBe('owner_protected');
  });

  it('answers 401 only as connection_revoked', () => {
    const sent = answer(new UnauthorizedException());
    expect(sent.status).toBe(401);
    expect(sent.body.error.code).toBe('connection_revoked');
  });

  it('answers 404 as not_found', () => {
    expect(answer(new NotFoundException()).body.error.code).toBe('not_found');
  });

  it('answers anything unexpected with a 500 to be retried', () => {
    const sent = answer(new Error('db down'));
    expect(sent.status).toBe(500);
    expect(sent.body.error.code).toBe('server_error');
  });
});
