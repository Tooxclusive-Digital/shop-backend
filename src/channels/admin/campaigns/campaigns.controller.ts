// src/channels/admin/campaigns/campaigns.controller.ts
import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  SetMetadata,
  UseGuards,
} from '@nestjs/common';
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { PlanGuard } from '../common/guards/plan.guard';
import { RequirePlanFeature } from '../common/decorator/require-plan-feature.decorator';
import { CurrentUser } from '../common/decorator/current-user.decorator';
import { User } from 'src/domains/iam/types/user.type';
import { CampaignService } from 'src/domains/campaigns/services/campaigns.service';
import { CampaignSendService } from 'src/domains/campaigns/services/campaign-send.service';
import { CampaignAudienceService } from 'src/domains/campaigns/services/campaign-audience.service';
import { CampaignReportPdfService } from 'src/domains/campaigns/services/campaign-report-pdf.service';
import { CampaignReportCsvService } from 'src/domains/campaigns/services/campaign-report-csv.service';
import { CampaignRenderService } from 'src/domains/campaigns/services/campaign-render.service';
import { CampaignVideoStillService } from 'src/domains/campaigns/services/campaign-video-still.service';
import {
  CreateCampaignDto,
  UpdateCampaignDto,
  ScheduleCampaignDto,
  SendTestDto,
  ListCampaignsDto,
  AudienceCountDto,
  PreviewCampaignDto,
  VideoStillDto,
} from './dto/campaign.dto';

@Controller('campaigns')
@UseGuards(JwtAuthGuard, PlanGuard)
@RequirePlanFeature('emailCampaigns')
export class CampaignsController extends BaseController {
  constructor(
    private readonly campaignService: CampaignService,
    private readonly campaignSendService: CampaignSendService,
    private readonly audienceService: CampaignAudienceService,
    private readonly reportPdfService: CampaignReportPdfService,
    private readonly reportCsvService: CampaignReportCsvService,
    private readonly renderService: CampaignRenderService,
    private readonly videoStillService: CampaignVideoStillService,
  ) {
    super();
  }

  // ── CRUD ────────────────────────────────────────────────────

  @Post()
  @SetMetadata('permissions', ['campaigns.manage'])
  create(@CurrentUser() user: User, @Body() body: CreateCampaignDto) {
    return this.campaignService.create(user.companyId, body);
  }

  @Get()
  @SetMetadata('permissions', ['campaigns.read'])
  list(@CurrentUser() user: User, @Query() q: ListCampaignsDto) {
    return this.campaignService.list(user.companyId, q);
  }

  @Get(':id')
  @SetMetadata('permissions', ['campaigns.read'])
  getById(@CurrentUser() user: User, @Param('id') id: string) {
    return this.campaignService.getWithEngagement(user.companyId, id);
  }

  @Patch(':id')
  @SetMetadata('permissions', ['campaigns.manage'])
  update(
    @CurrentUser() user: User,
    @Param('id') id: string,
    @Body() body: UpdateCampaignDto,
  ) {
    return this.campaignService.update(user.companyId, id, body);
  }

  @Delete(':id')
  @SetMetadata('permissions', ['campaigns.manage'])
  delete(@CurrentUser() user: User, @Param('id') id: string) {
    return this.campaignService.delete(user.companyId, id);
  }

  // ── Builder ─────────────────────────────────────────────────

  /**
   * The email as it will arrive, from unsaved content: the builder's
   * Preview. Works before email settings exist; links are not tagged.
   */
  @Post('preview')
  @SetMetadata('permissions', ['campaigns.manage'])
  async preview(@CurrentUser() user: User, @Body() body: PreviewCampaignDto) {
    const { html, missingProducts } = await this.renderService.render(
      {
        companyId: user.companyId,
        storeId: body.storeId,
        campaignId: null,
        contentJson: body.contentJson,
        subject: body.subject ?? null,
        previewText: body.previewText ?? null,
      },
      false,
    );
    return { html, missingProducts };
  }

  /** A video block's still with a play button drawn on. */
  @Post('video-still')
  @SetMetadata('permissions', ['campaigns.manage'])
  videoStill(@CurrentUser() user: User, @Body() body: VideoStillDto) {
    return this.videoStillService.makeStill(
      user.companyId,
      body.storeId,
      body.imageUrl,
    );
  }

  // ── Scheduling ──────────────────────────────────────────────

  @Post(':id/schedule')
  @SetMetadata('permissions', ['campaigns.manage'])
  schedule(
    @CurrentUser() user: User,
    @Param('id') id: string,
    @Body() body: ScheduleCampaignDto,
  ) {
    return this.campaignService.schedule(
      user.companyId,
      id,
      new Date(body.scheduledAt),
    );
  }

  @Post(':id/unschedule')
  @SetMetadata('permissions', ['campaigns.manage'])
  unschedule(@CurrentUser() user: User, @Param('id') id: string) {
    return this.campaignService.unschedule(user.companyId, id);
  }

  // ── Sending ─────────────────────────────────────────────────

  @Post(':id/send')
  @SetMetadata('permissions', ['campaigns.manage'])
  sendNow(@CurrentUser() user: User, @Param('id') id: string) {
    return this.campaignSendService.sendNow(user.companyId, id);
  }

  @Post(':id/test')
  @SetMetadata('permissions', ['campaigns.manage'])
  sendTest(
    @CurrentUser() user: User,
    @Param('id') id: string,
    @Body() body: SendTestDto,
  ) {
    return this.campaignSendService.sendTest(user.companyId, id, body.toEmail);
  }

  // ── Reports ─────────────────────────────────────────────────

  @Get(':id/report/pdf')
  @SetMetadata('permissions', ['campaigns.read'])
  getReportPdf(@CurrentUser() user: User, @Param('id') id: string) {
    return this.reportPdfService.generateAndUploadReport({
      companyId: user.companyId,
      campaignId: id,
    });
  }

  @Get(':id/report/csv')
  @SetMetadata('permissions', ['campaigns.read'])
  getReportCsv(@CurrentUser() user: User, @Param('id') id: string) {
    return this.reportCsvService.generateCsv({
      companyId: user.companyId,
      campaignId: id,
    });
  }

  // ── Audience preview ────────────────────────────────────────

  @Get('audience/count')
  @SetMetadata('permissions', ['campaigns.read'])
  audienceCount(@CurrentUser() user: User, @Query() q: AudienceCountDto) {
    return this.audienceService.count(
      user.companyId,
      q.storeId,
      q.audienceType,
    );
  }
}
