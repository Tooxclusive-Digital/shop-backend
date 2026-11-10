// main.ts
import { NestFactory } from '@nestjs/core';
import {
  FastifyAdapter,
  NestFastifyApplication,
} from '@nestjs/platform-fastify';
import { AppModule } from './app.module';
import { Logger } from 'nestjs-pino';
import { scheduledJobsEnabled } from './infrastructure/schedule/scheduled-jobs';
import { BadRequestException, ValidationPipe } from '@nestjs/common';
import fastifyCompress from '@fastify/compress';
import fastifyCookie from '@fastify/cookie';
import multipart from '@fastify/multipart';
import { isAllowedOrigin } from './infrastructure/cors/is-allowed-origin';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { ExternalModule } from './channels/external/external.module';

async function bootstrap() {
  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule,
    new FastifyAdapter({
      logger: false,
      bodyLimit: 10 * 1024 * 1024,
      trustProxy: true,
      // Headroom above Node's 8KB default. A request that exceeds it is
      // rejected by the HTTP parser before any middleware runs, so no
      // CORS headers are attached and the browser reports it as a CORS
      // failure rather than the 431 it actually is — an hour of looking
      // in the wrong place. Session cookies are the usual cause.
      http: { maxHeaderSize: 32 * 1024 },
    }),
    {
      bufferLogs: true,
      bodyParser: false,
    },
  );
  app.useLogger(app.get(Logger));

  // External partner API is served bare at /v1/* (fronted by api.<domain>);
  // everything else keeps the /api prefix
  app.setGlobalPrefix('api', {
    exclude: ['v1', 'v1/{*path}'],
  });

  // register Fastify plugins via import’d variables
  const fastify = app.getHttpAdapter().getInstance();

  // The matched route's pattern (/api/orders/:id) on the raw request, for
  // the request log's `route` (logger.module.ts).
  fastify.addHook('onRequest', (req, _reply, done) => {
    (req.raw as any).routeTemplate = req.routeOptions?.url;
    done();
  });
  await app.register(multipart, {
    limits: { fileSize: 10 * 1024 * 1024 }, // 10 MB max
  });

  await fastify.register(fastifyCompress as any);

  await fastify.register(fastifyCookie, {
    secret: process.env.COOKIE_SECRET, // if you need signed cookies
  });

  // main.ts — add after: const fastify = app.getHttpAdapter().getInstance();

  fastify.addContentTypeParser(
    'application/json',
    { parseAs: 'buffer' },
    (req: any, body: Buffer, done: any) => {
      req.rawBody = body; // ← attach raw buffer for webhook signature verification
      try {
        done(null, JSON.parse(body.toString()));
      } catch (err) {
        done(err);
      }
    },
  );

  app.use((req, res, next) => {
    // allow tag script to be embedded by any storefront domain
    if (req.path === '/api/storefront/analytics/tag.js') {
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Allow-Methods', 'GET,HEAD,OPTIONS');
      // no credentials for wildcard
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    }

    // handle preflight quickly if any
    if (
      req.method === 'OPTIONS' &&
      req.path === '/api/storefront/analytics/tag.js'
    ) {
      return res.status(204).send();
    }

    next();
  });

  app.enableCors({
    origin: (origin, callback) => {
      // Allow SSR / server-to-server / Postman
      if (!origin) return callback(null, true);

      if (isAllowedOrigin(origin)) {
        return callback(null, true);
      }

      return callback(new Error(`CORS blocked: ${origin}`), false);
    },

    methods: ['GET', 'HEAD', 'PUT', 'PATCH', 'POST', 'DELETE', 'OPTIONS'],
    credentials: true,
    allowedHeaders: [
      'Content-Type',
      'Authorization',
      'X-Store-Host',
      'X-API-Key',
    ],
    exposedHeaders: ['Content-Length', 'Content-Type'],
  });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
      // Log WHICH fields failed and why — a bare 400 with no detail has
      // cost us real debugging time more than once.
      exceptionFactory: (errors) => {
        const flatten = (
          errs: import('class-validator').ValidationError[],
          path = '',
        ): string[] =>
          errs.flatMap((e) => {
            const p = path ? `${path}.${e.property}` : e.property;
            const own = Object.values(e.constraints ?? {}).map(
              (msg) => `${p}: ${msg}`,
            );
            return [...own, ...flatten(e.children ?? [], p)];
          });
        const messages = flatten(errors);
        console.warn('[validation]', messages.join(' | '));
        return new BadRequestException(messages);
      },
    }),
  );

  // Partner API docs — external channel only, never admin/storefront routes
  const externalApiConfig = new DocumentBuilder()
    .setTitle('Partner API')
    .setDescription(
      'API-key authenticated integration API. Payment and delivery status ' +
        'are read as fields on the order resource. Rate limits: 60 reads/min ' +
        'and 10 writes/min per company.',
    )
    .setVersion('1.0')
    // servers make Postman/OpenAPI importers resolve absolute request URLs
    .addServer(process.env.PARTNER_API_URL ?? 'https://api.salescenta.com')
    .addServer(`http://localhost:${process.env.PORT || 8000}`)
    .addApiKey({ type: 'apiKey', name: 'X-API-Key', in: 'header' }, 'api-key')
    .build();
  const externalDoc = SwaggerModule.createDocument(app, externalApiConfig, {
    include: [ExternalModule],
  });
  SwaggerModule.setup('v1/docs', app, externalDoc, {
    useGlobalPrefix: false,
    jsonDocumentUrl: 'v1/docs/openapi.json',
  });

  const port = process.env.PORT! || 8000;
  await app.listen(port, '0.0.0.0');
  app.get(Logger).log(`🚀 Listening on port ${port}`);
  app
    .get(Logger)
    .log(
      scheduledJobsEnabled()
        ? 'Scheduled jobs on'
        : 'Scheduled jobs off outside production (SCHEDULED_JOBS=on to run them)',
    );
}

bootstrap();
