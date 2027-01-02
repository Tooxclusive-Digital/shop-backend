import { Module } from '@nestjs/common';
import { HealthController } from './channels/health/health.controller';
import { LoggerModule } from './infrastructure/logger';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { DrizzleModule } from './infrastructure/drizzle/drizzle.module';
import * as Joi from 'joi';
import { BullModule } from '@nestjs/bullmq';
import { ScheduleModule } from '@nestjs/schedule';
import { DomainsModule } from './domains/domains.module';
import { CacheModule } from './infrastructure/cache/cache.module';
import { LocationAccessModule } from './domains/iam/location-access/location-access.module';
import { ThrottlerModule, seconds } from '@nestjs/throttler';
import { ChannelsModule } from './channels/channels.module';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { AuditModule } from './domains/audit/audit.module';
import { AuditLogModule } from './infrastructure/audit/audit-log.module';
import { AuditInterceptor } from './channels/admin/audit/audit.interceptor';
import { scheduledJobsEnabled } from './infrastructure/schedule/scheduled-jobs';
import { DomainEventsModule } from './infrastructure/events/domain-events.module';
import { CorsModule } from './infrastructure/cors/cors.module';
import { AppVersionInterceptor } from './infrastructure/app-version/app-version.interceptor';
import { PhotoSizesModule } from './infrastructure/photo-sizes/photo-sizes.module';

@Module({
  controllers: [HealthController],
  imports: [
    ChannelsModule,
    DomainsModule,
    // Without the scheduler, every @Cron stays inert: crons run in production only.
    ...(scheduledJobsEnabled() ? [ScheduleModule.forRoot()] : []),
    DrizzleModule,
    LoggerModule,
    CacheModule,
    LocationAccessModule,
    DomainEventsModule,
    PhotoSizesModule,
    CorsModule,
    ConfigModule.forRoot({
      isGlobal: true,
      validationSchema: Joi.object({
        JWT_EXPIRATION: Joi.string().required(),
        JWT_REFRESH_EXPIRATION: Joi.string().required(),
        JWT_SECRET: Joi.string().required(),
        API_KEY_PEPPER: Joi.string().required(),
        RESEND_API_KEY: Joi.string().required(),
        DATABASE_URL: Joi.string().required(),
        CLIENT_URL: Joi.string().required(),
        CLIENT_DASHBOARD_URL: Joi.string().required(),
        API_URL: Joi.string().required(),
        AWS_ACCESS_KEY_ID: Joi.string().required(),
        AWS_SECRET_ACCESS_KEY: Joi.string().required(),
        AWS_REGION: Joi.string().required(),
        AWS_BUCKET_NAME: Joi.string().required(),
        // SalesCenta's own Stripe account (international payments, with
        // SalesCenta as the seller). Optional so a deployment without it
        // still boots; the service throws a clear error at call time.
        STRIPE_PLATFORM_SECRET_KEY: Joi.string().optional(),
        // shop-ai, the AI service, over Railway's private network
        // (ai-service.client.ts). Optional so a deployment without it still
        // boots; AI writing then answers 503 and refunds the credits.
        AI_SERVICE_URL: Joi.string().uri().optional(),
        AI_SERVICE_KEY: Joi.string().optional(),
        // Instagram DMs in Chats (domains/inbox/instagram). Optional so a
        // deployment without them still boots: nobody can connect an
        // account, and the worker leaves the queue alone.
        META_APP_ID: Joi.string().allow('').optional(),
        META_APP_SECRET: Joi.string().allow('').optional(),
        META_INSTAGRAM_CONFIG_ID: Joi.string().allow('').optional(),
        META_INSTAGRAM_REDIRECT_URI: Joi.string().allow('').optional(),
        META_WEBHOOK_VERIFY_TOKEN: Joi.string().allow('').optional(),
        // 32 bytes, base64: openssl rand -base64 32.
        MESSAGING_TOKEN_KEY: Joi.string().allow('').optional(),
        INSTAGRAM_PILOT_COMPANIES: Joi.string().allow('').optional(),
        // Paystack subaccounts: our own integration's keys, used for every
        // merchant except Enterprise (who keep their own). Optional so a
        // deployment without them still boots.
        PAYSTACK_PLATFORM_SECRET_KEY: Joi.string().optional(),
        PAYSTACK_PLATFORM_PUBLIC_KEY: Joi.string().optional(),
        // Our share of each merchant sale, as a percentage.
        PAYSTACK_PLATFORM_PERCENTAGE_CHARGE: Joi.number()
          .min(0)
          .max(100)
          .optional(),
      }),
    }),
    BullModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: async (configService: ConfigService) => ({
        connection: {
          host: configService.get('REDIS_HOST'),
          port: configService.get<number>('REDIS_PORT'),
          password: configService.get('REDIS_PASSWORD'),
          family: 0,
        },
        isGlobal: true,
      }),
    }),
    ThrottlerModule.forRoot({
      throttlers: [
        {
          // ttl is in milliseconds since @nestjs/throttler v5 — the previous
          // bare `60` meant 100 requests per 60ms, i.e. no limiting at all
          ttl: seconds(60),
          limit: 100, // general safety net
        },
      ],
    }),
    AuditModule,
    AuditLogModule,
  ],
  providers: [
    // Global rather than per-controller: the interceptor early-returns on
    // any route without @Audit metadata, so this does not change
    // behaviour for existing routes. It exists so that support staff
    // acting inside a merchant's account are logged on EVERY mutating
    // request — only a handful of routes carry @Audit, and full CRUD by
    // a third party has to be recorded wherever it happens, not only
    // where someone remembered to opt in.
    {
      provide: APP_INTERCEPTOR,
      useClass: AuditInterceptor,
    },
    // The Expo app's X-App-Version, which tells 2.0.0 and later from 1.1.1
    // for the stand-ins kept for 1.1.1 (src/infrastructure/app-version).
    {
      provide: APP_INTERCEPTOR,
      useClass: AppVersionInterceptor,
    },
  ],
})
export class AppModule {}
