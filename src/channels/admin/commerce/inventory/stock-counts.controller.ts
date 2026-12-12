import {
  Body,
  Controller,
  Get,
  Headers,
  Ip,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  SetMetadata,
  UseGuards,
} from '@nestjs/common';
import { User } from 'src/domains/iam/types/user.type';
import { LocationAccessService } from 'src/domains/iam/location-access/location-access.service';
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import { StockCountsService } from 'src/domains/commerce/inventory/services/stock-counts.service';
import { CurrentUser } from '../../common/decorator/current-user.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { PlanGuard } from '../../common/guards/plan.guard';
import {
  CountNowDto,
  CreateStockCountDto,
  SaveStockCountLinesDto,
} from './dto/stock-count.dto';

// Counting changes stock, so it takes what adjusting stock takes.
const COUNT = ['inventory.items.update', 'inventory.adjust'];

/**
 * Stock counts (StockCountsService): count a location, save as you go,
 * then apply. Each step acts at the count's location, so a person limited
 * to some locations counts only those.
 */
@Controller('inventory/counts')
@UseGuards(JwtAuthGuard, PlanGuard)
export class StockCountsController extends BaseController {
  constructor(
    private readonly counts: StockCountsService,
    private readonly locationAccess: LocationAccessService,
  ) {
    super();
  }

  @Get()
  @SetMetadata('permissions', ['inventory.read'])
  list(@CurrentUser() user: User, @Query('storeId') storeId?: string) {
    return this.counts.list(user.companyId, { storeId });
  }

  @Get(':countId')
  @SetMetadata('permissions', ['inventory.read'])
  get(
    @CurrentUser() user: User,
    @Param('countId', ParseUUIDPipe) countId: string,
  ) {
    return this.counts.get(user.companyId, countId);
  }

  @Post()
  @SetMetadata('permissions', COUNT)
  async create(
    @CurrentUser() user: User,
    @Body() dto: CreateStockCountDto,
    @Headers('user-agent') userAgent?: string,
  ) {
    await this.locationAccess.assertCanActAt(user, userAgent, dto.locationId);
    return this.counts.create(user.companyId, user, dto);
  }

  /** Started, counted and applied in one go: the app's count. */
  @Post('now')
  @SetMetadata('permissions', COUNT)
  async countNow(
    @CurrentUser() user: User,
    @Body() dto: CountNowDto,
    @Ip() ip: string,
    @Headers('user-agent') userAgent?: string,
  ) {
    await this.locationAccess.assertCanActAt(user, userAgent, dto.locationId);
    return this.counts.countNow(user.companyId, user, ip, dto);
  }

  @Patch(':countId/lines')
  @SetMetadata('permissions', COUNT)
  async saveLines(
    @CurrentUser() user: User,
    @Param('countId', ParseUUIDPipe) countId: string,
    @Body() dto: SaveStockCountLinesDto,
    @Headers('user-agent') userAgent?: string,
  ) {
    await this.assertAtCount(user, userAgent, countId);
    return this.counts.saveLines(user.companyId, user, countId, dto.lines);
  }

  @Post(':countId/complete')
  @SetMetadata('permissions', COUNT)
  async complete(
    @CurrentUser() user: User,
    @Param('countId', ParseUUIDPipe) countId: string,
    @Ip() ip: string,
    @Headers('user-agent') userAgent?: string,
  ) {
    await this.assertAtCount(user, userAgent, countId);
    return this.counts.complete(user.companyId, user, ip, countId);
  }

  @Post(':countId/cancel')
  @SetMetadata('permissions', COUNT)
  async cancel(
    @CurrentUser() user: User,
    @Param('countId', ParseUUIDPipe) countId: string,
    @Headers('user-agent') userAgent?: string,
  ) {
    await this.assertAtCount(user, userAgent, countId);
    return this.counts.cancel(user.companyId, user, countId);
  }

  private async assertAtCount(
    user: User,
    userAgent: string | undefined,
    countId: string,
  ) {
    const count = await this.counts.get(user.companyId, countId);
    await this.locationAccess.assertCanActAt(user, userAgent, count.locationId);
  }
}
