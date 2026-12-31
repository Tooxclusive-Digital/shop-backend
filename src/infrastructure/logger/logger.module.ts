import { Module, RequestMethod } from '@nestjs/common';
import { LoggerModule as PinoLoggerModule } from 'nestjs-pino';
import crypto from 'crypto';
import pino from 'pino';
import {
  errorFromLogArgs,
  noteJobError,
} from 'src/infrastructure/schedule/track-job';

const isProd = process.env.NODE_ENV === 'production';
const logtailToken = process.env.LOGTAIL_SOURCE_TOKEN;
const ingest = process.env.LOGTAIL_INGEST_HOST; // e.g. s123.eu-nbg-2.betterstackdata.com

@Module({
  imports: [
    PinoLoggerModule.forRoot({
      // Nest 11's route syntax: the library's default ('*', which the
      // global prefix makes '/api/*') logged "Unsupported route path"
      // warnings on every boot.
      forRoutes: [{ path: '{*splat}', method: RequestMethod.ALL }],
      pinoHttp: {
        // The single lever that decides what reaches Better Stack.
        //
        // A pino transport target's `level` can only filter *upward* from
        // the parent logger's level — never below it. So the parent has
        // to be the restrictive one in production: at 'warn', successful
        // requests are never emitted at all and cannot reach any target.
        //
        // In development the parent stays at 'debug' so the pretty
        // console shows everything, including 2xx. Nothing ships from a
        // dev machine anyway (the Better Stack target is only added when
        // its token is set), so there is no volume cost to this.
        level: process.env.LOG_LEVEL || (isProd ? 'warn' : 'debug'),

        // human-friendly iso timestamp in JSON
        timestamp: pino.stdTimeFunctions.isoTime,

        // An error logged while a scheduled job runs is that job's error
        // (see TrackJob).
        hooks: {
          logMethod(args, method, level) {
            if (level >= pino.levels.values.error) {
              noteJobError(errorFromLogArgs(args));
            }
            method.apply(this, args);
          },
        },

        // rename/shape core keys so they’re nicer to query in Better Stack
        messageKey: 'message', // rename "msg" -> "message"
        customAttributeKeys: {
          req: 'httpRequest',
          res: 'httpResponse',
          err: 'error',
          responseTime: 'latency_ms',
        },

        // add global props to every line
        customProps: (req, res) => ({
          service: process.env.APP_NAME || 'app',
          version: process.env.APP_VERSION || '0.0.0',
          env: process.env.NODE_ENV || 'development',
          requestId: (req as any).id, // mirrors req.id for easy filtering
          // The route's pattern (/api/orders/:id), set in main.ts, so
          // failures group by endpoint rather than by every id.
          route: (req as any).routeTemplate,
          status: res?.statusCode,
          // Who made it, set by JwtAuthGuard once the token checks out,
          // so a stream of 403s says whose they are.
          userId: (req as any).logUser?.id,
          companyId: (req as any).logUser?.companyId,
        }),

        // keep secrets out
        redact: {
          paths: [
            'req.headers.authorization',
            'req.headers.cookie',
            'res.headers["set-cookie"]',
            'req.body.password',
            'req.body.token',
          ],
          remove: true,
        },

        // request id for correlation
        genReqId: (req) =>
          (req.headers['x-request-id'] as string) || crypto.randomUUID(),

        // reduce noise
        autoLogging: {
          // /api is the apps' 30-second online check (HealthController).
          ignore: (req) =>
            ['/health', '/metrics', '/api', '/api/'].includes(req.url ?? ''),
        },

        // Grade each request so failures stand out. Successes stay at
        // 'info' rather than 'silent': silencing them kept them out of
        // Better Stack, but it also erased them from the dev console,
        // which is where you actually want to watch requests go by.
        //
        // What keeps 2xx/3xx out of Better Stack is the parent logger's
        // level in production (see `level` above, and the transport
        // comment below) — a transport target cannot filter below its
        // parent, so in prod the parent itself sits at warn.
        customLogLevel: (_req, res, err) => {
          if (err || res.statusCode >= 500) return 'error';
          if (res.statusCode >= 400) return 'warn';
          return 'info';
        },

        // multi-target transports: pretty console (dev) + Better Stack
        transport: {
          targets: [
            ...(!isProd
              ? [
                  {
                    target: 'pino-pretty',
                    level: process.env.LOG_LEVEL || 'debug',
                    options: {
                      singleLine: true,
                      colorize: true,
                      translateTime: 'SYS:standard',
                    },
                  } as const,
                ]
              : []),
            // A transport target's `level` can only filter *upward* from
            // the parent logger's level — it cannot be more restrictive.
            // With the parent at info, every info record reached this
            // target no matter what LOGTAIL_LEVEL said, and nothing
            // errored to signal it. The parent's prod level of 'warn' is
            // what actually keeps 2xx/3xx out; this is a floor, not the
            // mechanism.
            //
            // Belt and braces: if LOG_LEVEL is ever set to info/debug in
            // production, the parent stops filtering — but this target's
            // own level still holds at warn, so successes reach the
            // console and not Better Stack.
            ...(logtailToken && ingest
              ? [
                  {
                    target: '@logtail/pino',
                    level: process.env.LOGTAIL_LEVEL || 'warn',
                    options: {
                      sourceToken: logtailToken,
                      // Better Stack doc requires full https URL to your ingest host
                      options: { endpoint: `https://${ingest}` },
                    },
                  } as const,
                ]
              : []),
          ],
        },

        // slimmer req/res payloads
        serializers: {
          req(req) {
            return {
              id: (req as any).id,
              method: req.method,
              url: req.url,
              headers: { host: req.headers?.host, origin: req.headers?.origin },
              remoteAddress: req.socket?.remoteAddress,
              userAgent: req.headers?.['user-agent'],
            };
          },
          res(res) {
            return { statusCode: res.statusCode };
          },
        },
      },
    }),
  ],
  exports: [PinoLoggerModule],
})
export class LoggerModule {}
