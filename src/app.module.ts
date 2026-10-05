import { Module } from '@nestjs/common';
import { LoggerModule } from './infrastructure/logger';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { DrizzleModule } from './infrastructure/drizzle/drizzle.module';
import * as Joi from 'joi';
import { BullModule } from '@nestjs/bullmq';
import { ScheduleModule } from '@nestjs/schedule';
import { DomainsModule } from './domains/domains.module';
import { CacheModule } from './infrastructure/cache/cache.module';
import { ThrottlerModule, seconds } from '@nestjs/throttler';
import { ChannelsModule } from './channels/channels.module';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { AuditModule } from './domains/audit/audit.module';
import { AuditLogModule } from './infrastructure/audit/audit-log.module';
import { AuditInterceptor } from './channels/admin/audit/audit.interceptor';
import { scheduledJobsEnabled } from './infrastructure/schedule/scheduled-jobs';

@Module({
  imports: [
    ChannelsModule,
    DomainsModule,
    // Without the scheduler, every @Cron stays inert: crons run in production only.
    ...(scheduledJobsEnabled() ? [ScheduleModule.forRoot()] : []),
    DrizzleModule,
    LoggerModule,
    CacheModule,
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
        // Stripe Connect: the platform's own credentials. Optional so a
        // deployment that doesn't offer Stripe still boots — the service
        // throws a clear error at call time instead.
        STRIPE_PLATFORM_SECRET_KEY: Joi.string().optional(),
        STRIPE_PLATFORM_PUBLISHABLE_KEY: Joi.string().optional(),
        STRIPE_CONNECT_WEBHOOK_SECRET: Joi.string().optional(),
        // Platform fee: basis points (250 = 2.5%) with a minor-unit floor,
        // since Stripe's fixed per-charge component makes a flat percentage
        // loss-making on small baskets.
        STRIPE_PLATFORM_FEE_BPS: Joi.number().integer().min(0).optional(),
        STRIPE_PLATFORM_FEE_FLOOR_MINOR: Joi.number()
          .integer()
          .min(0)
          .optional(),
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
  ],
})
export class AppModule {}
