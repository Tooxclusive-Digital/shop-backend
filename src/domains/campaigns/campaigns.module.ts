import { Module } from '@nestjs/common';
import { StorefrontConfigModule } from 'src/domains/storefront-config/storefront-config.module';
import { ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { EmailSenderConfigService } from './services/email-sender-config.service';
import { CampaignService } from './services/campaigns.service';
import { CampaignAudienceService } from './services/campaign-audience.service';
import { CampaignSendService } from './services/campaign-send.service';
import { CampaignWebhookService } from './services/campaign-webhook.service';
import { CampaignBounceSuppressionCronService } from './services/campaign-bounce-suppression.cron.service';
import { CampaignUnsubscribeService } from './services/campaign-unsubscribe.service';
import { CampaignReportPdfService } from './services/campaign-report-pdf.service';
import { CampaignReportCsvService } from './services/campaign-report-csv.service';
import { ResendProvider } from '../notification/email/resend.provider';
import { SendingDomainsService } from '../notification/email/services/sending-domains.service';
import { AwsService } from 'src/infrastructure/aws/aws.service';
import { CatalogModule } from '../catalog/catalog.module';
import { StoresModule } from '../commerce/stores/stores.module';
import { CampaignRenderService } from './services/campaign-render.service';
import { CampaignVideoStillService } from './services/campaign-video-still.service';

@Module({
  imports: [
    CatalogModule,
    StoresModule,
    StorefrontConfigModule,
    JwtModule.registerAsync({
      useFactory: async (configService: ConfigService) => ({
        secret: configService.get<string>('JWT_SECRET'),
      }),
      inject: [ConfigService],
    }),
  ],
  providers: [
    ResendProvider,
    SendingDomainsService,
    EmailSenderConfigService,
    CampaignService,
    CampaignAudienceService,
    CampaignSendService,
    CampaignWebhookService,
    CampaignBounceSuppressionCronService,
    CampaignUnsubscribeService,
    CampaignReportPdfService,
    CampaignReportCsvService,
    CampaignRenderService,
    CampaignVideoStillService,
    AwsService,
  ],
  exports: [
    EmailSenderConfigService,
    CampaignService,
    CampaignAudienceService,
    CampaignSendService,
    CampaignWebhookService,
    CampaignBounceSuppressionCronService,
    CampaignUnsubscribeService,
    CampaignReportPdfService,
    CampaignReportCsvService,
    CampaignRenderService,
    CampaignVideoStillService,
  ],
})
export class CampaignsModule {}
