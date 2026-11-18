import { hostname } from 'node:os';

/**
 * Which server this is, in the logs: the Railway service and environment
 * when there are any, and the host. Several servers can share one Redis,
 * and a log line has to say which one wrote it.
 */
export function whereAmI(env: NodeJS.ProcessEnv = process.env): string {
  return [env.RAILWAY_SERVICE_NAME, env.RAILWAY_ENVIRONMENT_NAME, hostname()]
    .filter(Boolean)
    .join(' / ');
}
