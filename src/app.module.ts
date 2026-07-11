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

@Module({
  imports: [
    ChannelsModule,
    DomainsModule,
    ScheduleModule.forRoot(),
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
  ],
})
export class AppModule {}
