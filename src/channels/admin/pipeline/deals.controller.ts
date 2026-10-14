import {
  Body,
  Controller,
  Get,
  Ip,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  SetMetadata,
  UseGuards,
} from '@nestjs/common';
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import { User } from 'src/domains/iam/types/user.type';
import { DealsService } from 'src/domains/pipeline/deals.service';
import { DealMovesService } from 'src/domains/pipeline/deal-moves.service';
import { DealActivitiesService } from 'src/domains/pipeline/deal-activities.service';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { CurrentUser } from '../common/decorator/current-user.decorator';
import { FollowUpsEnabledGuard } from './follow-ups-enabled.guard';
import {
  ActivitiesQueryDto,
  ArchiveDealDto,
  BoardQueryDto,
  CompleteFollowUpDto,
  CreateActivityDto,
  CreateDealDto,
  CustomerMatchQueryDto,
  MoveDealDto,
  RestoreDealDto,
  SnoozeFollowUpDto,
  StageColumnQueryDto,
  StoreQueryDto,
  UndoMoveDto,
  UpdateDealDto,
  UploadUrlDto,
} from './dto/pipeline.dto';

@Controller('deals')
@UseGuards(JwtAuthGuard, FollowUpsEnabledGuard)
export class DealsController extends BaseController {
  constructor(
    private readonly deals: DealsService,
    private readonly moves: DealMovesService,
    private readonly activities: DealActivitiesService,
  ) {
    super();
  }

  // Fixed paths first, so ':dealId' doesn't swallow them.

  @Get('board')
  @SetMetadata('permissions', ['deals.read'])
  board(@CurrentUser() user: User, @Query() query: BoardQueryDto) {
    return this.deals.board(user, query);
  }

  /** The next page of one column. */
  @Get('column')
  @SetMetadata('permissions', ['deals.read'])
  column(@CurrentUser() user: User, @Query() query: StageColumnQueryDto) {
    return this.deals.column(user, query);
  }

  @Get('customer-match')
  @SetMetadata('permissions', ['deals.create'])
  customerMatch(
    @CurrentUser() user: User,
    @Query() query: CustomerMatchQueryDto,
  ) {
    return this.deals.matchCustomer(user, query.storeId, query.phone);
  }

  @Get('assignable-users')
  @SetMetadata('permissions', ['deals.read'])
  assignableUsers(@CurrentUser() user: User, @Query() query: StoreQueryDto) {
    return this.deals.assignableUsers(user, query.storeId);
  }

  @Post()
  @SetMetadata('permissions', ['deals.create'])
  create(
    @CurrentUser() user: User,
    @Ip() ip: string,
    @Body() dto: CreateDealDto,
  ) {
    return this.deals.create(user, dto, user, ip);
  }

  @Get(':dealId')
  @SetMetadata('permissions', ['deals.read'])
  get(
    @CurrentUser() user: User,
    @Param('dealId', ParseUUIDPipe) dealId: string,
  ) {
    return this.deals.getDetail(user, dealId);
  }

  @Patch(':dealId')
  @SetMetadata('permissions', ['deals.update'])
  update(
    @CurrentUser() user: User,
    @Ip() ip: string,
    @Param('dealId', ParseUUIDPipe) dealId: string,
    @Body() dto: UpdateDealDto,
  ) {
    return this.deals.update(user, dealId, dto, user, ip);
  }

  @Post(':dealId/move')
  @SetMetadata('permissions', ['deals.update'])
  move(
    @CurrentUser() user: User,
    @Ip() ip: string,
    @Param('dealId', ParseUUIDPipe) dealId: string,
    @Body() dto: MoveDealDto,
  ) {
    return this.moves.move(user, dealId, dto, user, ip);
  }

  @Post(':dealId/undo-move')
  @SetMetadata('permissions', ['deals.update'])
  undoMove(
    @CurrentUser() user: User,
    @Ip() ip: string,
    @Param('dealId', ParseUUIDPipe) dealId: string,
    @Body() dto: UndoMoveDto,
  ) {
    return this.moves.undoMove(user, dealId, dto.moveId, user, ip);
  }

  @Post(':dealId/archive')
  @SetMetadata('permissions', ['deals.update'])
  archive(
    @CurrentUser() user: User,
    @Ip() ip: string,
    @Param('dealId', ParseUUIDPipe) dealId: string,
    @Body() dto: ArchiveDealDto,
  ) {
    return this.deals.archive(user, dealId, dto.version, user, ip);
  }

  @Post(':dealId/restore')
  @SetMetadata('permissions', ['deals.update'])
  restore(
    @CurrentUser() user: User,
    @Ip() ip: string,
    @Param('dealId', ParseUUIDPipe) dealId: string,
    @Body() dto: RestoreDealDto,
  ) {
    return this.deals.restore(user, dealId, dto.nextFollowUpOn, user, ip);
  }

  // ---------------- Timeline ----------------

  @Get(':dealId/activities')
  @SetMetadata('permissions', ['deals.read'])
  listActivities(
    @CurrentUser() user: User,
    @Param('dealId', ParseUUIDPipe) dealId: string,
    @Query() query: ActivitiesQueryDto,
  ) {
    return this.activities.list(user, dealId, query);
  }

  @Post(':dealId/activities')
  @SetMetadata('permissions', ['deals.update'])
  createActivity(
    @CurrentUser() user: User,
    @Param('dealId', ParseUUIDPipe) dealId: string,
    @Body() dto: CreateActivityDto,
  ) {
    return this.activities.create(user, dealId, dto);
  }

  @Post(':dealId/attachments/upload-url')
  @SetMetadata('permissions', ['deals.update'])
  uploadUrl(
    @CurrentUser() user: User,
    @Param('dealId', ParseUUIDPipe) dealId: string,
    @Body() dto: UploadUrlDto,
  ) {
    return this.activities.uploadUrl(user, dealId, dto);
  }

  @Post(':dealId/follow-ups/:activityId/complete')
  @SetMetadata('permissions', ['deals.update'])
  completeFollowUp(
    @CurrentUser() user: User,
    @Param('dealId', ParseUUIDPipe) dealId: string,
    @Param('activityId', ParseUUIDPipe) activityId: string,
    @Body() dto: CompleteFollowUpDto,
  ) {
    return this.moves.completeFollowUp(user, dealId, activityId, dto);
  }

  @Post(':dealId/follow-ups/:activityId/snooze')
  @SetMetadata('permissions', ['deals.update'])
  snoozeFollowUp(
    @CurrentUser() user: User,
    @Param('dealId', ParseUUIDPipe) dealId: string,
    @Param('activityId', ParseUUIDPipe) activityId: string,
    @Body() dto: SnoozeFollowUpDto,
  ) {
    return this.moves.snoozeFollowUp(user, dealId, activityId, dto);
  }
}
