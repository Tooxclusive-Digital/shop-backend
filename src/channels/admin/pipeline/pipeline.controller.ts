import {
  Body,
  Controller,
  Delete,
  Get,
  Ip,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  SetMetadata,
  UseGuards,
} from '@nestjs/common';
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import { User } from 'src/domains/iam/types/user.type';
import { PipelineService } from 'src/domains/pipeline/pipeline.service';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { CurrentUser } from '../common/decorator/current-user.decorator';
import { FollowUpsEnabledGuard } from './follow-ups-enabled.guard';
import {
  ApplyTemplateDto,
  ArchiveStageQueryDto,
  CreatePipelineDto,
  CreateStageDto,
  PipelineQueryDto,
  RenamePipelineDto,
  ReorderPipelinesDto,
  ReorderStagesDto,
  SetupPipelineDto,
  UpdateStageDto,
  WebsiteLeadsDto,
} from './dto/pipeline.dto';

@Controller('pipeline')
@UseGuards(JwtAuthGuard, FollowUpsEnabledGuard)
export class PipelineController extends BaseController {
  constructor(private readonly pipeline: PipelineService) {
    super();
  }

  /**
   * The store's pipelines and one's stages (the first unless one is
   * named), or the templates to set the first up from.
   */
  @Get()
  @SetMetadata('permissions', ['deals.read'])
  get(@CurrentUser() user: User, @Query() query: PipelineQueryDto) {
    return this.pipeline.getPipeline(user, query.storeId, query.pipelineId);
  }

  /** The store's first pipeline, from the template picked on first open. */
  @Post('setup')
  @SetMetadata('permissions', ['deals.settings'])
  setup(
    @CurrentUser() user: User,
    @Ip() ip: string,
    @Body() dto: SetupPipelineDto,
  ) {
    return this.pipeline.setupFromTemplate(
      user,
      dto.storeId,
      dto.templateKey,
      user,
      ip,
    );
  }

  // ---------------- Pipelines ----------------

  @Post('pipelines')
  @SetMetadata('permissions', ['deals.settings'])
  createPipeline(
    @CurrentUser() user: User,
    @Ip() ip: string,
    @Body() dto: CreatePipelineDto,
  ) {
    return this.pipeline.createPipeline(user, dto, user, ip);
  }

  @Put('pipelines/order')
  @SetMetadata('permissions', ['deals.settings'])
  reorderPipelines(
    @CurrentUser() user: User,
    @Ip() ip: string,
    @Body() dto: ReorderPipelinesDto,
  ) {
    return this.pipeline.reorderPipelines(
      user,
      dto.storeId,
      dto.pipelineIds,
      user,
      ip,
    );
  }

  @Patch('pipelines/:pipelineId')
  @SetMetadata('permissions', ['deals.settings'])
  renamePipeline(
    @CurrentUser() user: User,
    @Ip() ip: string,
    @Param('pipelineId', ParseUUIDPipe) pipelineId: string,
    @Body() dto: RenamePipelineDto,
  ) {
    return this.pipeline.renamePipeline(user, pipelineId, dto.name, user, ip);
  }

  /** Archives the pipeline. Refused while it has live deals. */
  @Delete('pipelines/:pipelineId')
  @SetMetadata('permissions', ['deals.settings'])
  archivePipeline(
    @CurrentUser() user: User,
    @Ip() ip: string,
    @Param('pipelineId', ParseUUIDPipe) pipelineId: string,
  ) {
    return this.pipeline.archivePipeline(user, pipelineId, user, ip);
  }

  /** Gives the pipeline a template's stages, moving deals as mapped. */
  @Post('pipelines/:pipelineId/apply-template')
  @SetMetadata('permissions', ['deals.settings'])
  applyTemplate(
    @CurrentUser() user: User,
    @Ip() ip: string,
    @Param('pipelineId', ParseUUIDPipe) pipelineId: string,
    @Body() dto: ApplyTemplateDto,
  ) {
    return this.pipeline.applyTemplate(user, pipelineId, dto, user, ip);
  }

  @Get('pipelines/:pipelineId/removed-stages')
  @SetMetadata('permissions', ['deals.settings'])
  removedStages(
    @CurrentUser() user: User,
    @Param('pipelineId', ParseUUIDPipe) pipelineId: string,
  ) {
    return this.pipeline.listRemovedStages(user, pipelineId);
  }

  /**
   * Which pipeline the store's website enquiries and quote requests open
   * deals in (null: none), and who owns them (null: nobody).
   */
  @Put('website-leads')
  @SetMetadata('permissions', ['deals.settings'])
  setWebsiteLeads(
    @CurrentUser() user: User,
    @Ip() ip: string,
    @Body() dto: WebsiteLeadsDto,
  ) {
    return this.pipeline.setWebsiteLeads(user, dto, user, ip);
  }

  // ---------------- Stages ----------------

  @Post('stages')
  @SetMetadata('permissions', ['deals.settings'])
  createStage(
    @CurrentUser() user: User,
    @Ip() ip: string,
    @Body() dto: CreateStageDto,
  ) {
    return this.pipeline.createStage(user, dto, user, ip);
  }

  @Put('stages/order')
  @SetMetadata('permissions', ['deals.settings'])
  reorderStages(
    @CurrentUser() user: User,
    @Ip() ip: string,
    @Body() dto: ReorderStagesDto,
  ) {
    return this.pipeline.reorderStages(
      user,
      dto.pipelineId,
      dto.stageIds,
      user,
      ip,
    );
  }

  @Patch('stages/:stageId')
  @SetMetadata('permissions', ['deals.settings'])
  updateStage(
    @CurrentUser() user: User,
    @Ip() ip: string,
    @Param('stageId', ParseUUIDPipe) stageId: string,
    @Body() dto: UpdateStageDto,
  ) {
    return this.pipeline.updateStage(user, stageId, dto, user, ip);
  }

  /**
   * Removes (archives) the stage. One with deals needs `moveDealsTo`, the
   * stage they go to first.
   */
  @Delete('stages/:stageId')
  @SetMetadata('permissions', ['deals.settings'])
  archiveStage(
    @CurrentUser() user: User,
    @Ip() ip: string,
    @Param('stageId', ParseUUIDPipe) stageId: string,
    @Query() query: ArchiveStageQueryDto,
  ) {
    return this.pipeline.archiveStage(
      user,
      stageId,
      { moveDealsTo: query.moveDealsTo },
      user,
      ip,
    );
  }

  @Post('stages/:stageId/restore')
  @SetMetadata('permissions', ['deals.settings'])
  restoreStage(
    @CurrentUser() user: User,
    @Ip() ip: string,
    @Param('stageId', ParseUUIDPipe) stageId: string,
  ) {
    return this.pipeline.restoreStage(user, stageId, user, ip);
  }
}
