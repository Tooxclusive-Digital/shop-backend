import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { EmailSenderConfigService } from './services/email-sender-config.service';
import { CampaignService } from './services/campaigns.service';
import { CampaignAudienceService } from './services/campaign-audience.service';
import { CampaignSendService } from './services/campaign-send.service';
import { CampaignWebhookService } from './services/campaign-webhook.service';
import { CampaignUnsubscribeService } from './services/campaign-unsubscribe.service';
import { ResendProvider } from '../notification/resend.provider';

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
    ResendProvider,
    EmailSenderConfigService,
    CampaignService,
    CampaignAudienceService,
    CampaignSendService,
    CampaignWebhookService,
    CampaignUnsubscribeService,
  ],
  exports: [
    EmailSenderConfigService,
    CampaignService,
    CampaignAudienceService,
    CampaignSendService,
    CampaignWebhookService,
    CampaignUnsubscribeService,
  ],
})
export class CampaignsModule {}
