import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { StorefrontConfigService } from './services/storefront-config.service';
import { ApiKeysService } from 'src/domains/iam/api-keys/api-keys.service';
import { StoresService } from '../commerce/stores/stores.service';
import { AwsService } from 'src/infrastructure/aws/aws.service';
import { StorefrontOverrideService } from './services/storefront-override.service';
import { BaseThemeAdminService } from './services/base-theme-admin.service';
import { StorefrontRevalidateService } from './services/storefront-revalidate.service';
import { StorefrontPreviewTokenService } from './services/storefront-preview-token.service';

@Module({
  imports: [
    JwtModule.registerAsync({
      useFactory: async (configService: ConfigService) => ({
        secret: configService.get<string>('JWT_SECRET'),
      }),
      inject: [ConfigService],
    }),
  ],
  providers: [
    StorefrontConfigService,
    ApiKeysService,
    StoresService,
    AwsService,
    StorefrontOverrideService,
    BaseThemeAdminService,
    StorefrontRevalidateService,
    StorefrontPreviewTokenService,
  ],
  exports: [
    StorefrontConfigService,
    StorefrontOverrideService,
    BaseThemeAdminService,
    StorefrontRevalidateService,
    StorefrontPreviewTokenService,
  ],
})
export class StorefrontConfigModule {}
