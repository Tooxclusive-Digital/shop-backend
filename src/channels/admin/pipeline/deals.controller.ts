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
import { DealsService } from 'src/domains/pipeline/deals.service';
import { DealMovesService } from 'src/domains/pipeline/deal-moves.service';
import { DealActivitiesService } from 'src/domains/pipeline/deal-activities.service';
import { DealProductsService } from 'src/domains/pipeline/deal-products.service';
import { DealBulkService } from 'src/domains/pipeline/deal-bulk.service';
import { DealPeopleService } from 'src/domains/pipeline/deal-people.service';
import { DealQuotesService } from 'src/domains/pipeline/deal-quotes.service';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { CurrentUser } from '../common/decorator/current-user.decorator';
import { FollowUpsEnabledGuard } from './follow-ups-enabled.guard';
import {
  ActivitiesQueryDto,
  AddCollaboratorDto,
  AttachDealQuoteDto,
  NewDealFromQuoteDto,
  CreateDealQuoteDto,
  ArchiveDealDto,
  BoardQueryDto,
  BulkDealsDto,
  CompleteFollowUpDto,
  CreateActivityDto,
  CreateDealDto,
  CustomerMatchQueryDto,
  DealListQueryDto,
  MoveDealDto,
  ReplaceDealProductsDto,
  RestoreDealDto,
  SnoozeDealDto,
  SnoozeFollowUpDto,
  StageColumnQueryDto,
  StoreQueryDto,
  UndoMoveDto,
  UpdateDealDto,
  UploadUrlDto,
  VersionDto,
} from './dto/pipeline.dto';

@Controller('deals')
@UseGuards(JwtAuthGuard, FollowUpsEnabledGuard)
export class DealsController extends BaseController {
  constructor(
    private readonly deals: DealsService,
    private readonly moves: DealMovesService,
    private readonly activities: DealActivitiesService,
    private readonly products: DealProductsService,
    private readonly bulk: DealBulkService,
    private readonly people: DealPeopleService,
    private readonly dealQuotes: DealQuotesService,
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

  /** The list view: every matching deal across stages, sorted, paged. */
  @Get('list')
  @SetMetadata('permissions', ['deals.read'])
  list(@CurrentUser() user: User, @Query() query: DealListQueryDto) {
    return this.deals.list(user, query);
  }

  /** One action over the deals ticked in the list. */
  @Post('bulk')
  @SetMetadata('permissions', ['deals.update'])
  runBulk(
    @CurrentUser() user: User,
    @Ip() ip: string,
    @Body() dto: BulkDealsDto,
  ) {
    return this.bulk.run(user, dto, user, ip);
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

  /**
   * From a quote's page: the customer's live deals the quote could join,
   * and the pipelines a new deal could open in.
   */
  @Get('quote-options/:quoteId')
  @SetMetadata('permissions', ['deals.update', 'quotes.read'])
  quoteOptions(
    @CurrentUser() user: User,
    @Param('quoteId', ParseUUIDPipe) quoteId: string,
  ) {
    return this.dealQuotes.dealOptions(user, quoteId);
  }

  /** A new deal from a quote that isn't on one, with the quote added. */
  @Post('from-quote/:quoteId')
  @SetMetadata('permissions', ['deals.create', 'quotes.read'])
  newDealFromQuote(
    @CurrentUser() user: User,
    @Ip() ip: string,
    @Param('quoteId', ParseUUIDPipe) quoteId: string,
    @Body() dto: NewDealFromQuoteDto,
  ) {
    return this.dealQuotes.newDealFromQuote(user, quoteId, dto, user, ip);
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

  /** Puts off the next follow-up, whichever one it is. */
  @Post(':dealId/snooze')
  @SetMetadata('permissions', ['deals.update'])
  snooze(
    @CurrentUser() user: User,
    @Param('dealId', ParseUUIDPipe) dealId: string,
    @Body() dto: SnoozeDealDto,
  ) {
    return this.moves.snoozeDeal(user, dealId, dto);
  }

  // ---------------- Products ----------------

  /** The deal's whole product list, as the editor shows it. */
  @Put(':dealId/products')
  @SetMetadata('permissions', ['deals.update'])
  replaceProducts(
    @CurrentUser() user: User,
    @Ip() ip: string,
    @Param('dealId', ParseUUIDPipe) dealId: string,
    @Body() dto: ReplaceDealProductsDto,
  ) {
    return this.products.replace(user, dealId, dto, user, ip);
  }

  @Post(':dealId/products/refresh-prices')
  @SetMetadata('permissions', ['deals.update'])
  refreshPrices(
    @CurrentUser() user: User,
    @Ip() ip: string,
    @Param('dealId', ParseUUIDPipe) dealId: string,
    @Body() dto: VersionDto,
  ) {
    return this.products.refreshPrices(user, dealId, dto.version, user, ip);
  }

  // ---------------- Quotes ----------------

  /** A quote for the deal's customer and products, linked to the deal. */
  @Post(':dealId/quotes')
  @SetMetadata('permissions', ['deals.update', 'quotes.create'])
  createQuote(
    @CurrentUser() user: User,
    @Ip() ip: string,
    @Param('dealId', ParseUUIDPipe) dealId: string,
    @Body() dto: CreateDealQuoteDto,
  ) {
    return this.dealQuotes.create(user, dealId, dto, user, ip);
  }

  /** The customer's existing quotes that could be added to the deal. */
  @Get(':dealId/quotes/attachable')
  @SetMetadata('permissions', ['deals.update', 'quotes.read'])
  attachableQuotes(
    @CurrentUser() user: User,
    @Param('dealId', ParseUUIDPipe) dealId: string,
  ) {
    return this.dealQuotes.attachable(user, dealId);
  }

  /**
   * Adds one of the customer's existing quotes to the deal, which takes
   * its products and value, and catches up with how far the quote has
   * got.
   */
  @Post(':dealId/quotes/attach')
  @SetMetadata('permissions', ['deals.update', 'quotes.read'])
  attachQuote(
    @CurrentUser() user: User,
    @Ip() ip: string,
    @Param('dealId', ParseUUIDPipe) dealId: string,
    @Body() dto: AttachDealQuoteDto,
  ) {
    return this.dealQuotes.attach(user, dealId, dto.quoteId, user, ip);
  }

  // ---------------- People ----------------

  @Get(':dealId/collaborators')
  @SetMetadata('permissions', ['deals.read'])
  listCollaborators(
    @CurrentUser() user: User,
    @Param('dealId', ParseUUIDPipe) dealId: string,
  ) {
    return this.people.list(user, dealId);
  }

  /** The owner or a manager adds someone who works on deals here. */
  @Post(':dealId/collaborators')
  @SetMetadata('permissions', ['deals.update'])
  addCollaborator(
    @CurrentUser() user: User,
    @Param('dealId', ParseUUIDPipe) dealId: string,
    @Body() dto: AddCollaboratorDto,
  ) {
    return this.people.add(user, dealId, dto.userId);
  }

  /** The owner or a manager takes someone off; anyone can leave. */
  @Delete(':dealId/collaborators/:userId')
  @SetMetadata('permissions', ['deals.read'])
  removeCollaborator(
    @CurrentUser() user: User,
    @Param('dealId', ParseUUIDPipe) dealId: string,
    @Param('userId', ParseUUIDPipe) userId: string,
  ) {
    return this.people.remove(user, dealId, userId);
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
