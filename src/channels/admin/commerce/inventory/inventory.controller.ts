// src/modules/inventory/inventory.controller.ts
import {
  Body,
  Controller,
  Get,
  Ip,
  Param,
  Patch,
  Post,
  Delete,
  SetMetadata,
  UseGuards,
  Query,
  Headers,
  BadRequestException,
  ForbiddenException,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { User } from 'src/domains/iam/types/user.type';
import { LocationAccessService } from 'src/domains/iam/location-access/location-access.service';
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import {
  AdjustInventoryLevelDto,
  CreateLocationDto,
  CreateTransferDto,
  SetInventoryLevelDto,
  UpdateLocationDto,
  UpdateStoreLocationsDto,
  UpdateTransferStatusDto,
} from './dto';
import { InventoryLocationsService } from 'src/domains/commerce/inventory/services/inventory-locations.service';
import {
  InventoryStockService,
  MIN_OVERVIEW_ROWS,
} from 'src/domains/commerce/inventory/services/inventory-stock.service';
import { InventoryTransfersService } from 'src/domains/commerce/inventory/services/inventory-transfers.service';
import { InventoryLedgerService } from 'src/domains/commerce/inventory/services/inventory-ledger.service';
import { CurrentUser } from '../../common/decorator/current-user.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { PlanGuard } from '../../common/guards/plan.guard';
import { RequirePlanFeature } from '../../common/decorator/require-plan-feature.decorator';
import { ListInventoryMovementsDto } from './dto/list-invertory-movements.dto';
import { InventoryReportService } from 'src/domains/reports/services/inventory-report.service';
import { UpdateTransferItemsDto } from './dto/update-transfer-items.dto';
import {
  DispatchTransferDto,
  ReceiveTransferDto,
  RequestTransferDto,
  MatchTransferLinesDto,
  ResolveTransferDto,
  TransferReasonDto,
} from './dto/transfer-steps.dto';

@Controller('inventory')
@UseGuards(JwtAuthGuard, PlanGuard)
export class InventoryController extends BaseController {
  constructor(
    private readonly locationsService: InventoryLocationsService,
    private readonly stockService: InventoryStockService,
    private readonly transfersService: InventoryTransfersService,
    private readonly svc: InventoryLedgerService,
    private readonly inventoryReportService: InventoryReportService,
    private readonly locationAccess: LocationAccessService,
  ) {
    super();
  }

  // ----------------- Locations -----------------
  @Get('locations')
  @SetMetadata('permissions', ['locations.read'])
  getLocations(@CurrentUser() user: User, @Query('storeId') storeId: string) {
    return this.locationsService.getLocationsForStore(user.companyId, storeId);
  }

  @Post('locations')
  @SetMetadata('permissions', ['locations.create'])
  createLocation(
    @CurrentUser() user: User,
    @Body() dto: CreateLocationDto,
    @Ip() ip: string,
  ) {
    return this.locationsService.createLocation(user.companyId, dto, user, ip);
  }

  @Patch('locations/:locationId')
  @SetMetadata('permissions', ['locations.update'])
  updateLocation(
    @CurrentUser() user: User,
    @Param('locationId') locationId: string,
    @Body() dto: UpdateLocationDto,
    @Ip() ip: string,
  ) {
    return this.locationsService.updateLocation(
      user.companyId,
      locationId,
      dto,
      user,
      ip,
    );
  }

  @Delete('locations/:locationId')
  @SetMetadata('permissions', ['locations.delete'])
  deleteLocation(
    @CurrentUser() user: User,
    @Param('locationId') locationId: string,
    @Ip() ip: string,
  ) {
    console.log(
      `Deleting location ${locationId} for company ${user.companyId}`,
    );
    return this.locationsService.deleteLocation(
      user.companyId,
      locationId,
      user,
      ip,
    );
  }

  // ----------------- Store ↔ Locations -----------------
  @Get('stores/:storeId/locations/options')
  @SetMetadata('permissions', ['locations.read'])
  getStoreLocationOptions(
    @CurrentUser() user: User,
    @Param('storeId') storeId: string,
  ) {
    return this.locationsService.getStoreLocationOptions(
      user.companyId,
      storeId,
    );
  }

  @Get('stores/:storeId/locations')
  @SetMetadata('permissions', ['locations.read'])
  async getStoreLocations(
    @CurrentUser() user: User,
    @Param('storeId') storeId: string,
  ) {
    const locations = await this.locationsService.getStoreLocations(
      user.companyId,
      storeId,
    );

    return locations;
  }

  @Patch('stores/:storeId/locations')
  @SetMetadata('permissions', ['inventory.locations.assign'])
  updateStoreLocations(
    @CurrentUser() user: User,
    @Param('storeId') storeId: string,
    @Body() dto: UpdateStoreLocationsDto,
    @Ip() ip: string,
  ) {
    return this.locationsService.updateStoreLocations(
      user.companyId,
      storeId,
      dto,
      user,
      ip,
    );
  }

  // ----------------- Inventory Items (stock) -----------------
  @Patch('items/level')
  @SetMetadata('permissions', ['inventory.items.update', 'inventory.adjust'])
  async setInventoryLevel(
    @CurrentUser() user: User,
    @Body() dto: SetInventoryLevelDto,
    @Ip() ip: string,
    @Headers('user-agent') userAgent?: string,
  ) {
    await this.locationAccess.assertCanActAt(user, userAgent, dto.locationId);
    return this.stockService.setInventoryLevel(
      user.companyId,
      dto.productVariantId,
      dto.quantity,
      dto.safetyStock,
      user,
      ip,
      dto.locationId ? { locationId: dto.locationId } : undefined,
    );
  }

  @Patch('items/adjust')
  @SetMetadata('permissions', ['inventory.items.update', 'inventory.adjust'])
  async adjustInventoryLevel(
    @CurrentUser() user: User,
    @Body() dto: AdjustInventoryLevelDto,
    @Ip() ip: string,
    @Headers('user-agent') userAgent?: string,
  ) {
    await this.locationAccess.assertCanActAt(user, userAgent, dto.locationId);
    return this.stockService.adjustInventoryLevel(
      user.companyId,
      dto.productVariantId,
      dto.locationId,
      dto.delta,
      user,
      ip,
      { reason: dto.reason, note: dto.notes },
    );
  }

  @Get('overview')
  @SetMetadata('permissions', ['inventory.read'])
  async getInventoryOverview(
    @CurrentUser() user: User,
    @Query('locationId') locationId?: string,
    @Query('search') search?: string,
    @Query('status') status?: 'active' | 'draft' | 'archived',
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
    @Query('storeId') storeId?: string,
  ) {
    const stock = await this.stockService.getInventoryOverview(user.companyId, {
      locationId,
      search,
      status,
      limit: Math.max(Number(limit) || 0, MIN_OVERVIEW_ROWS),
      offset: offset ? Number(offset) : 0,
      storeId,
    });
    return stock;
  }

  /**
   * How many variants are low at a location: what the Stock list's low
   * filter shows there (the default warehouse when none is given). The
   * app's Home "Low on stock" row.
   */
  @Get('overview/low-stock-count')
  @SetMetadata('permissions', ['inventory.read'])
  async countLowStock(
    @CurrentUser() user: User,
    @Query('storeId') storeId?: string,
    @Query('locationId') locationId?: string,
  ) {
    if (!storeId) throw new BadRequestException('storeId is required');
    const count = await this.stockService.countLowStock(
      user.companyId,
      storeId,
      locationId,
    );
    return { count };
  }

  // ----------------- Transfers -----------------
  @Get('transfers/store/:storeId')
  @RequirePlanFeature('multiLocation')
  @SetMetadata('permissions', ['inventory.transfers.read'])
  listTransfers(@CurrentUser() user: User, @Param('storeId') storeId: string) {
    return this.transfersService.listTransfers(user.companyId, storeId);
  }

  // Where a transfer can go, or a request ask from: every location in the
  // company, with its store.
  @Get('transfers/places')
  @RequirePlanFeature('multiLocation')
  @SetMetadata('permissions', ['inventory.transfers.read'])
  listTransferPlaces(@CurrentUser() user: User) {
    return this.transfersService.listTransferPlaces(user.companyId);
  }

  @Get('transfers/:transferId')
  @RequirePlanFeature('multiLocation')
  @SetMetadata('permissions', ['inventory.transfers.read'])
  getTransfer(
    @CurrentUser() user: User,
    @Param('transferId') transferId: string,
  ) {
    return this.transfersService.getTransferById(user.companyId, transferId);
  }

  // Store to store: what each line becomes in the destination store, for
  // the new-transfer and request pages. Reads only.
  @Post('transfers/match')
  @HttpCode(HttpStatus.OK)
  @RequirePlanFeature('multiLocation')
  @SetMetadata('permissions', ['inventory.transfers.read'])
  matchTransferLines(
    @CurrentUser() user: User,
    @Body() dto: MatchTransferLinesDto,
  ) {
    return this.transfersService.matchForStores(
      user.companyId,
      dto.fromLocationId,
      dto.toLocationId,
      dto.variantIds,
    );
  }

  @Post('transfers')
  @RequirePlanFeature('multiLocation')
  @SetMetadata('permissions', ['inventory.transfers.create'])
  async createTransfer(
    @CurrentUser() user: User,
    @Body() dto: CreateTransferDto,
    @Ip() ip: string,
    @Headers('user-agent') userAgent?: string,
  ) {
    // Stock goes out only from the person's own locations; any can receive.
    await this.locationAccess.assertCanActAt(
      user,
      userAgent,
      dto.fromLocationId,
    );
    return this.transfersService.createTransfer(user.companyId, dto, user, ip);
  }

  // The old free status change: kept for the shipped Expo app, and mapped
  // onto the steps below so it can't move stock twice or undo a finished
  // transfer (InventoryTransfersService.updateTransferStatus).
  @Patch('transfers/:transferId/status')
  @RequirePlanFeature('multiLocation')
  @SetMetadata('permissions', ['inventory.transfers.update'])
  updateTransferStatus(
    @CurrentUser() user: User,
    @Param('transferId') transferId: string,
    @Body() dto: UpdateTransferStatusDto,
    @Ip() ip: string,
    @Headers('user-agent') userAgent?: string,
  ) {
    return this.transfersService.updateTransferStatus(
      user.companyId,
      transferId,
      dto,
      user,
      ip,
      userAgent,
    );
  }

  // ----- The steps, each done by its own side (docs/transfers/plan.md) -----

  /** A Sales Lead asks for stock for a shop they work at. */
  @Post('transfers/requests')
  @RequirePlanFeature('multiLocation')
  @SetMetadata('permissions', ['inventory.transfers.request'])
  requestTransfer(
    @CurrentUser() user: User,
    @Body() dto: RequestTransferDto,
    @Ip() ip: string,
    @Headers('user-agent') userAgent?: string,
  ) {
    return this.transfersService.requestTransfer(user.companyId, dto, {
      user,
      ip,
      userAgent,
    });
  }

  @Post('transfers/:transferId/accept')
  @RequirePlanFeature('multiLocation')
  @SetMetadata('permissions', ['inventory.transfers.dispatch'])
  acceptTransferRequest(
    @CurrentUser() user: User,
    @Param('transferId') transferId: string,
    @Body() dto: TransferReasonDto,
    @Ip() ip: string,
    @Headers('user-agent') userAgent?: string,
  ) {
    return this.transfersService.acceptRequest(
      user.companyId,
      transferId,
      dto,
      {
        user,
        ip,
        userAgent,
      },
    );
  }

  @Post('transfers/:transferId/decline')
  @RequirePlanFeature('multiLocation')
  @SetMetadata('permissions', ['inventory.transfers.dispatch'])
  declineTransferRequest(
    @CurrentUser() user: User,
    @Param('transferId') transferId: string,
    @Body() dto: TransferReasonDto,
    @Ip() ip: string,
    @Headers('user-agent') userAgent?: string,
  ) {
    return this.transfersService.declineRequest(
      user.companyId,
      transferId,
      dto,
      { user, ip, userAgent },
    );
  }

  /** A draft or request, before anything moves. Who may: see the service. */
  @Post('transfers/:transferId/cancel')
  @RequirePlanFeature('multiLocation')
  @SetMetadata('permissions', ['inventory.transfers.read'])
  cancelTransfer(
    @CurrentUser() user: User,
    @Param('transferId') transferId: string,
    @Body() dto: TransferReasonDto,
    @Ip() ip: string,
    @Headers('user-agent') userAgent?: string,
  ) {
    const perms = user.permissions ?? [];
    if (
      !perms.includes('inventory.transfers.create') &&
      !perms.includes('inventory.transfers.dispatch') &&
      !perms.includes('inventory.transfers.request')
    ) {
      throw new ForbiddenException(
        "You don't have permission to perform this action.",
      );
    }
    return this.transfersService.cancelTransfer(
      user.companyId,
      transferId,
      dto,
      { user, ip, userAgent },
    );
  }

  @Post('transfers/:transferId/dispatch')
  @RequirePlanFeature('multiLocation')
  @SetMetadata('permissions', ['inventory.transfers.dispatch'])
  dispatchTransfer(
    @CurrentUser() user: User,
    @Param('transferId') transferId: string,
    @Body() dto: DispatchTransferDto,
    @Ip() ip: string,
    @Headers('user-agent') userAgent?: string,
  ) {
    return this.transfersService.dispatchTransfer(
      user.companyId,
      transferId,
      dto,
      { user, ip, userAgent },
    );
  }

  @Post('transfers/:transferId/receive')
  @RequirePlanFeature('multiLocation')
  @SetMetadata('permissions', ['inventory.transfers.receive'])
  receiveTransfer(
    @CurrentUser() user: User,
    @Param('transferId') transferId: string,
    @Body() dto: ReceiveTransferDto,
    @Ip() ip: string,
    @Headers('user-agent') userAgent?: string,
  ) {
    return this.transfersService.receiveTransfer(
      user.companyId,
      transferId,
      dto,
      { user, ip, userAgent },
    );
  }

  @Post('transfers/:transferId/resolve')
  @RequirePlanFeature('multiLocation')
  @SetMetadata('permissions', ['inventory.transfers.resolve'])
  resolveTransfer(
    @CurrentUser() user: User,
    @Param('transferId') transferId: string,
    @Body() dto: ResolveTransferDto,
    @Ip() ip: string,
    @Headers('user-agent') userAgent?: string,
  ) {
    return this.transfersService.resolveShortfall(
      user.companyId,
      transferId,
      dto,
      { user, ip, userAgent },
    );
  }

  @Post('transfers/:transferId/recall')
  @RequirePlanFeature('multiLocation')
  @SetMetadata('permissions', ['inventory.transfers.resolve'])
  recallTransfer(
    @CurrentUser() user: User,
    @Param('transferId') transferId: string,
    @Body() dto: TransferReasonDto,
    @Ip() ip: string,
    @Headers('user-agent') userAgent?: string,
  ) {
    return this.transfersService.recallTransfer(
      user.companyId,
      transferId,
      dto,
      { user, ip, userAgent },
    );
  }

  @Patch('transfers/:transferId/items')
  @RequirePlanFeature('multiLocation')
  // A draft at the origin, or a request by the Sales Lead who made it:
  // any of these lets someone in, the service checks which.
  @SetMetadata('permissions', ['inventory.transfers.read'])
  updateTransferItems(
    @CurrentUser() user: User,
    @Param('transferId') transferId: string,
    @Body() dto: UpdateTransferItemsDto,
    @Ip() ip: string,
    @Headers('user-agent') userAgent?: string,
  ) {
    const perms = user.permissions ?? [];
    if (
      !['update', 'create', 'dispatch', 'request'].some((p) =>
        perms.includes(`inventory.transfers.${p}`),
      )
    ) {
      throw new ForbiddenException(
        "You don't have permission to perform this action.",
      );
    }
    return this.transfersService.updateTransferItems(
      user.companyId,
      transferId,
      dto,
      user,
      ip,
      userAgent,
    );
  }

  @Get('stores/:storeId/transfers/history')
  @RequirePlanFeature('multiLocation')
  @SetMetadata('permissions', ['inventory.transfers.read'])
  getStoreTransferHistory(
    @CurrentUser() user: User,
    @Param('storeId') storeId: string,
  ) {
    return this.transfersService.getStoreTransferHistory(
      user.companyId,
      storeId,
    );
  }

  /// -----------------Stock Movements -----------------
  @Get('movements')
  @SetMetadata('permissions', ['inventory.transfers.read'])
  list(
    @CurrentUser() user: User,
    @Query() q: ListInventoryMovementsDto,
    @Query('type[]') rawTypes?: string | string[],
  ) {
    const types = rawTypes
      ? Array.isArray(rawTypes)
        ? rawTypes
        : [rawTypes]
      : undefined;

    return this.svc.list(user.companyId, { ...q, types });
  }

  // ----------------- Reports -----------------
  @Get('reports/stock-snapshot')
  @SetMetadata('permissions', ['inventory.read'])
  exportStockSnapshot(
    @CurrentUser() user: User,
    @Query('locationId') locationId?: string,
    @Query('format') format?: 'csv' | 'excel' | 'pdf',
  ) {
    return this.inventoryReportService.exportStockSnapshot(user.companyId, {
      locationId,
      format,
    });
  }

  @Get('reports/low-stock')
  @SetMetadata('permissions', ['inventory.read'])
  exportLowStock(
    @CurrentUser() user: User,
    @Query('format') format?: 'csv' | 'excel' | 'pdf',
  ) {
    return this.inventoryReportService.exportLowStock(user.companyId, {
      format,
    });
  }

  @Get('reports/movements')
  @SetMetadata('permissions', ['inventory.read'])
  exportMovements(
    @CurrentUser() user: User,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('types') types?: string,
    @Query('locationId') locationId?: string,
    @Query('format') format?: 'csv' | 'excel' | 'pdf',
  ) {
    return this.inventoryReportService.exportMovements(user.companyId, {
      from,
      to,
      types: types ? types.split(',') : undefined,
      locationId,
      format,
    });
  }

  @Get('reports/transfer-summary')
  @SetMetadata('permissions', ['inventory.read'])
  exportTransferSummary(
    @CurrentUser() user: User,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('format') format?: 'csv' | 'excel' | 'pdf',
  ) {
    return this.inventoryReportService.exportTransferSummary(user.companyId, {
      from,
      to,
      format,
    });
  }

  @Get('reports/valuation')
  @SetMetadata('permissions', ['inventory.read'])
  exportValuation(
    @CurrentUser() user: User,
    @Query('locationId') locationId?: string,
    @Query('format') format?: 'csv' | 'excel' | 'pdf',
  ) {
    return this.inventoryReportService.exportValuation(user.companyId, {
      locationId,
      format,
    });
  }

  @Get('reports/dispatch-summary')
  @UseGuards(JwtAuthGuard, PlanGuard)
  @RequirePlanFeature('dispatch')
  @SetMetadata('permissions', ['inventory.read'])
  exportDispatchSummary(
    @CurrentUser() user: User,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('format') format?: 'csv' | 'excel' | 'pdf',
  ) {
    return this.inventoryReportService.exportDispatchSummary(user.companyId, {
      from,
      to,
      format,
    });
  }

  @Get('reports/dead-stock')
  @SetMetadata('permissions', ['inventory.read'])
  exportDeadStock(
    @CurrentUser() user: User,
    @Query('days') days?: string,
    @Query('format') format?: 'csv' | 'excel' | 'pdf',
  ) {
    return this.inventoryReportService.exportDeadStock(user.companyId, {
      days: days ? parseInt(days, 10) : undefined,
      format,
    });
  }

  @Get('reports/stock-period')
  @SetMetadata('permissions', ['inventory.read'])
  exportStockPeriod(
    @CurrentUser() user: User,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('format') format?: 'csv' | 'excel' | 'pdf',
  ) {
    return this.inventoryReportService.exportStockPeriod(user.companyId, {
      from,
      to,
      format,
    });
  }
}
