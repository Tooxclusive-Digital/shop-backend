"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.CampaignsModule = void 0;
const common_1 = require("@nestjs/common");
const config_1 = require("@nestjs/config");
const jwt_1 = require("@nestjs/jwt");
const email_sender_config_service_1 = require("./services/email-sender-config.service");
const campaigns_service_1 = require("./services/campaigns.service");
const campaign_audience_service_1 = require("./services/campaign-audience.service");
const campaign_send_service_1 = require("./services/campaign-send.service");
const campaign_webhook_service_1 = require("./services/campaign-webhook.service");
const campaign_unsubscribe_service_1 = require("./services/campaign-unsubscribe.service");
const campaign_report_pdf_service_1 = require("./services/campaign-report-pdf.service");
const campaign_report_csv_service_1 = require("./services/campaign-report-csv.service");
const resend_provider_1 = require("../notification/resend.provider");
const aws_service_1 = require("../../infrastructure/aws/aws.service");
let CampaignsModule = class CampaignsModule {
};
exports.CampaignsModule = CampaignsModule;
exports.CampaignsModule = CampaignsModule = __decorate([
    (0, common_1.Module)({
        imports: [
            jwt_1.JwtModule.registerAsync({
                useFactory: async (configService) => ({
                    secret: configService.get('JWT_SECRET'),
                }),
                inject: [config_1.ConfigService],
            }),
        ],
        providers: [
            resend_provider_1.ResendProvider,
            email_sender_config_service_1.EmailSenderConfigService,
            campaigns_service_1.CampaignService,
            campaign_audience_service_1.CampaignAudienceService,
            campaign_send_service_1.CampaignSendService,
            campaign_webhook_service_1.CampaignWebhookService,
            campaign_unsubscribe_service_1.CampaignUnsubscribeService,
            campaign_report_pdf_service_1.CampaignReportPdfService,
            campaign_report_csv_service_1.CampaignReportCsvService,
            aws_service_1.AwsService,
        ],
        exports: [
            email_sender_config_service_1.EmailSenderConfigService,
            campaigns_service_1.CampaignService,
            campaign_audience_service_1.CampaignAudienceService,
            campaign_send_service_1.CampaignSendService,
            campaign_webhook_service_1.CampaignWebhookService,
            campaign_unsubscribe_service_1.CampaignUnsubscribeService,
            campaign_report_pdf_service_1.CampaignReportPdfService,
            campaign_report_csv_service_1.CampaignReportCsvService,
        ],
    })
], CampaignsModule);
//# sourceMappingURL=campaigns.module.js.map