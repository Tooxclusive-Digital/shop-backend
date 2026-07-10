// main.ts
import { NestFactory } from '@nestjs/core';
import {
  FastifyAdapter,
  NestFastifyApplication,
} from '@nestjs/platform-fastify';
import { AppModule } from './app.module';
import { Logger } from 'nestjs-pino';
import { ValidationPipe } from '@nestjs/common';
import fastifyCompress from '@fastify/compress';
import fastifyCookie from '@fastify/cookie';
import multipart from '@fastify/multipart';
import { isAllowedOrigin } from './infrastructure/cors/is-allowed-origin';

async function bootstrap() {
  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule,
    new FastifyAdapter({
      logger: false,
      bodyLimit: 10 * 1024 * 1024,
      trustProxy: true,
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
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Store-Host', 'X-API-Key'],
    exposedHeaders: ['Content-Length', 'Content-Type'],
  });

  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));

  const port = process.env.PORT! || 8000;
  await app.listen(port, '0.0.0.0');
  app.get(Logger).log(`🚀 Listening on port ${port}`);
}

bootstrap();
