import {
  CanActivate,
  createParamDecorator,
  ExecutionContext,
  Injectable,
} from '@nestjs/common';
import {
  CentahrConnectService,
  type CentahrConnection,
} from 'src/domains/integration/centahr/centahr-connect.service';
import { connectionRevoked } from 'src/domains/integration/centahr/centahr.errors';

/**
 * CentaHR's server calls carry `Authorization: Bearer {connection_key}`.
 * The key is the company: every read and write is scoped to it. A
 * missing, unknown or revoked key is 401 connection_revoked, and 401 is
 * used for nothing else, because CentaHR then holds every change until
 * the owner reconnects.
 */
@Injectable()
export class CentahrKeyGuard implements CanActivate {
  constructor(private readonly connect: CentahrConnectService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest();
    const header = String(req.headers?.authorization ?? '');
    const key = header.toLowerCase().startsWith('bearer ')
      ? header.slice(7).trim()
      : null;
    const conn = await this.connect.authenticate(key);
    if (!conn) throw connectionRevoked();
    req.centahr = conn;
    return true;
  }
}

/** The connection the call's key belongs to (CentahrKeyGuard). */
export const Connection = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): CentahrConnection =>
    ctx.switchToHttp().getRequest().centahr,
);
