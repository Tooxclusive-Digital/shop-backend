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
  CreateStageDto,
  ReorderStagesDto,
  SetupPipelineDto,
  StoreQueryDto,
  UpdateStageDto,
} from './dto/pipeline.dto';

@Controller('pipeline')
@UseGuards(JwtAuthGuard, FollowUpsEnabledGuard)
export class PipelineController extends BaseController {
  constructor(private readonly pipeline: PipelineService) {
    super();
  }

  /** The store's stages, or the templates to set them up from. */
  @Get()
  @SetMetadata('permissions', ['deals.read'])
  get(@CurrentUser() user: User, @Query() query: StoreQueryDto) {
    return this.pipeline.getPipeline(user, query.storeId);
  }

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
      dto.storeId,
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

  /** Archives the stage. Refused while it still holds deals. */
  @Delete('stages/:stageId')
  @SetMetadata('permissions', ['deals.settings'])
  archiveStage(
    @CurrentUser() user: User,
    @Ip() ip: string,
    @Param('stageId', ParseUUIDPipe) stageId: string,
  ) {
    return this.pipeline.archiveStage(user, stageId, user, ip);
  }
}
