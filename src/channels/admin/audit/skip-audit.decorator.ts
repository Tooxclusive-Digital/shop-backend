import { SetMetadata } from '@nestjs/common';
import { SKIP_AUDIT_KEY } from './constant/audit.constant';

/**
 * Keeps a route out of the audit log.
 *
 * Every mutation is recorded by default, so this is the escape hatch for the
 * two cases where that produces noise rather than a record:
 *
 * - the service behind the route already logs the change itself, with the
 *   fields that changed — the interceptor's row would be a worse duplicate;
 * - the route mutates something an owner has no interest in, like a realtime
 *   auth handshake fired on every page load.
 */
export const SkipAudit = () => SetMetadata(SKIP_AUDIT_KEY, true);
