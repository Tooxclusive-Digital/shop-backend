import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { StorefrontConfigService } from './services/storefront-config.service';
import { StoresService } from '../commerce/stores/stores.service';
import { AwsService } from 'src/infrastructure/aws/aws.service';
import { StorefrontOverrideService } from './services/storefront-override.service';
import { BaseThemeAdminService } from './services/base-theme-admin.service';
import { StorefrontRevalidateService } from './services/storefront-revalidate.service';
import { StorefrontPreviewTokenService } from './services/storefront-preview-token.service';
import { SampleShopService } from './services/sample-shop.service';
import { AnnouncementResultsService } from './services/announcement-results.service';
import { CompanySettingsModule } from '../company-settings/company-settings.module';

@Module({
  imports: [
    CompanySettingsModule,
    JwtModule.registerAsync({
      useFactory: async (configService: ConfigService) => ({
        secret: configService.get<string>('JWT_SECRET'),
      }),
      inject: [ConfigService],
    }),
  ],
  providers: [
    StorefrontConfigService,
    StoresService,
    AwsService,
    StorefrontOverrideService,
    BaseThemeAdminService,
    StorefrontRevalidateService,
    StorefrontPreviewTokenService,
    SampleShopService,
    AnnouncementResultsService,
  ],
  exports: [
    AnnouncementResultsService,
    StorefrontConfigService,
    StorefrontOverrideService,
    BaseThemeAdminService,
    StorefrontRevalidateService,
    StorefrontPreviewTokenService,
    SampleShopService,
  ],
})
export class StorefrontConfigModule {}
