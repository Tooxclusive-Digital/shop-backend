"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const core_1 = require("@nestjs/core");
const platform_fastify_1 = require("@nestjs/platform-fastify");
const app_module_1 = require("./app.module");
const nestjs_pino_1 = require("nestjs-pino");
const common_1 = require("@nestjs/common");
const compress_1 = require("@fastify/compress");
const cookie_1 = require("@fastify/cookie");
const multipart_1 = require("@fastify/multipart");
const is_allowed_origin_1 = require("./infrastructure/cors/is-allowed-origin");
async function bootstrap() {
    const app = await core_1.NestFactory.create(app_module_1.AppModule, new platform_fastify_1.FastifyAdapter({
        logger: false,
        bodyLimit: 10 * 1024 * 1024,
        trustProxy: true,
    }), {
        bufferLogs: true,
        bodyParser: false,
    });
    app.useLogger(app.get(nestjs_pino_1.Logger));
    app.setGlobalPrefix('api');
    const fastify = app.getHttpAdapter().getInstance();
    await app.register(multipart_1.default, {
        limits: { fileSize: 10 * 1024 * 1024 },
    });
    await fastify.register(compress_1.default);
    await fastify.register(cookie_1.default, {
        secret: process.env.COOKIE_SECRET,
    });
    fastify.addContentTypeParser('application/json', { parseAs: 'buffer' }, (req, body, done) => {
        req.rawBody = body;
        try {
            done(null, JSON.parse(body.toString()));
        }
        catch (err) {
            done(err);
        }
    });
    app.use((req, res, next) => {
        if (req.path === '/api/storefront/analytics/tag.js') {
            res.setHeader('Access-Control-Allow-Origin', '*');
            res.setHeader('Access-Control-Allow-Methods', 'GET,HEAD,OPTIONS');
            res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
        }
        if (req.method === 'OPTIONS' &&
            req.path === '/api/storefront/analytics/tag.js') {
            return res.status(204).send();
        }
        next();
    });
    app.enableCors({
        origin: (origin, callback) => {
            if (!origin)
                return callback(null, true);
            if ((0, is_allowed_origin_1.isAllowedOrigin)(origin)) {
                return callback(null, true);
            }
            return callback(new Error(`CORS blocked: ${origin}`), false);
        },
        methods: ['GET', 'HEAD', 'PUT', 'PATCH', 'POST', 'DELETE', 'OPTIONS'],
        credentials: true,
        allowedHeaders: ['Content-Type', 'Authorization', 'X-Store-Host'],
        exposedHeaders: ['Content-Length', 'Content-Type'],
    });
    app.useGlobalPipes(new common_1.ValidationPipe({ whitelist: true, transform: true }));
    const port = process.env.PORT || 8000;
    await app.listen(port, '0.0.0.0');
    app.get(nestjs_pino_1.Logger).log(`🚀 Listening on port ${port}`);
}
bootstrap();
//# sourceMappingURL=main.js.map