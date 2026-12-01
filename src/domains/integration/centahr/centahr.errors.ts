import { HttpException } from '@nestjs/common';

/**
 * An error in the shape CentaHR reads (phase-2-api.md): `{ error: { code,
 * message } }`. CentaHR acts on the status, so each one matters:
 * - 401 holds every change until the owner reconnects;
 * - 404 ends the person's link for good;
 * - 403, 409 and 422 fail that one change;
 * - anything else is retried.
 * The message is shown to HR, so it's written for a person.
 */
export class CentahrError extends HttpException {
  constructor(
    status: number,
    readonly code: string,
    message: string,
  ) {
    super({ error: { code, message } }, status);
  }
}

export const connectionRevoked = () =>
  new CentahrError(
    401,
    'connection_revoked',
    'This SalesCenta connection was disconnected. Reconnect it from CentaHR.',
  );

export const personNotFound = () =>
  new CentahrError(
    404,
    'not_found',
    "That person isn't on this company's SalesCenta any more.",
  );

export const ownerProtected = () =>
  new CentahrError(
    403,
    'owner_protected',
    "That's the SalesCenta account owner, whose access CentaHR never changes.",
  );

export const alreadyElsewhere = (email: string) =>
  new CentahrError(
    409,
    'already_elsewhere',
    `${email} already uses SalesCenta at another company.`,
  );

export const invalidValue = (message: string) =>
  new CentahrError(422, 'invalid_value', message);

/** The body an error is answered with, for storing against its key. */
export function errorBody(err: HttpException): {
  error: { code: string; message: string };
} {
  const res = err.getResponse() as any;
  if (res?.error?.code) return res;
  const raw = typeof res === 'string' ? res : (res?.message ?? err.message);
  return {
    error: {
      code: 'error',
      // Validation errors come as a list of messages.
      message: Array.isArray(raw) ? raw.join('; ') : String(raw),
    },
  };
}
