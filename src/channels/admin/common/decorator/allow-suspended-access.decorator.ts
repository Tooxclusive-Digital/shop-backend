import { SetMetadata } from '@nestjs/common';

// Marks a controller/route as reachable even when a company's subscription
// is expired — e.g. auth and billing itself, so a suspended merchant can
// still log in and pay to restore access.
export const ALLOW_SUSPENDED_ACCESS_KEY = 'allowSuspendedAccess';
export const AllowSuspendedAccess = () =>
  SetMetadata(ALLOW_SUSPENDED_ACCESS_KEY, true);
