import {
  Body,
  Controller,
  Delete,
  Get,
  Ip,
  Param,
  Patch,
  Post,
  SetMetadata,
  UseGuards,
} from '@nestjs/common';
import { User } from 'src/domains/iam/types/user.type';
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import { CreateStoreDto } from './dto/create-store.dto';
import { UpdateStoreDto } from './dto/update-store.dto';
import { UpdateStoreDomainsDto } from './dto/update-store-domains.dto';
import { SetStoreBookingsDto } from './dto/set-store-bookings.dto';
import { SetStoreDirectFulfilmentDto } from './dto/set-store-direct-fulfilment.dto';
import { SetStoreDeliveryProofDto } from './dto/set-store-delivery-proof.dto';
import { StoresService } from 'src/domains/commerce/stores/stores.service';
import { CurrentUser } from '../../common/decorator/current-user.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { UserStoreAccessService } from 'src/domains/auth/services/user-store-access.service';

@Controller('stores')
@UseGuards(JwtAuthGuard)
export class StoresController extends BaseController {
  constructor(
    private readonly storesService: StoresService,
    private readonly userStoreAccess: UserStoreAccessService,
  ) {
    super();
  }

  // --------------------------------------------------------------------------
  // Company-level summary (stores + domains)
  // --------------------------------------------------------------------------

  @Get('company-all')
  @SetMetadata('permissions', ['stores.read'])
  getCompanyStoresSummary(@CurrentUser() user: User) {
    return this.storesService.getCompanyStoresSummary(user.companyId);
  }

  // --------------------------------------------------------------------------
  // Accessible stores (scoped to user) — must be before :storeId
  // --------------------------------------------------------------------------

  @Get('accessible-stores')
  @SetMetadata('permissions', ['stores.read'])
  getAccessibleStores(@CurrentUser() user: User) {
    return this.userStoreAccess.getStoresForUser(user.id);
  }

  @Get('users/:userId/stores')
  @SetMetadata('permissions', ['users.read'])
  getUserStores(@Param('userId') userId: string) {
    return this.userStoreAccess.getStoresForUser(userId);
  }

  // --------------------------------------------------------------------------
  // Stores CRUD
  // --------------------------------------------------------------------------

  @Get()
  @SetMetadata('permissions', ['stores.read'])
  getStores(@CurrentUser() user: User) {
    return this.storesService.getStoresByCompany(user.companyId);
  }

  @Post()
  @SetMetadata('permissions', ['stores.create'])
  createStore(
    @CurrentUser() user: User,
    @Body() dto: CreateStoreDto,
    @Ip() ip: string,
  ) {
    return this.storesService.createStore(user.companyId, dto, user, ip);
  }

  // Whether this store takes bookings, and whether it can be turned off.
  @Get(':storeId/bookings')
  @SetMetadata('permissions', ['stores.read'])
  getStoreBookings(
    @CurrentUser() user: User,
    @Param('storeId') storeId: string,
  ) {
    return this.storesService.getBookingsSwitch(user.companyId, storeId);
  }

  // Off is refused (409) while customers have upcoming appointments here.
  @Patch(':storeId/bookings')
  @SetMetadata('permissions', ['stores.update'])
  setStoreBookings(
    @CurrentUser() user: User,
    @Param('storeId') storeId: string,
    @Body() dto: SetStoreBookingsDto,
  ) {
    return this.storesService.setBookingsEnabled(
      user.companyId,
      storeId,
      dto.enabled,
    );
  }

  // Enterprise only: whether this store may fulfil orders without dispatch.
  @Get(':storeId/direct-fulfilment')
  @SetMetadata('permissions', ['stores.read'])
  getStoreDirectFulfilment(
    @CurrentUser() user: User,
    @Param('storeId') storeId: string,
  ) {
    return this.storesService.getDirectFulfilmentSwitch(
      user.companyId,
      storeId,
    );
  }

  @Patch(':storeId/direct-fulfilment')
  @SetMetadata('permissions', ['stores.update'])
  setStoreDirectFulfilment(
    @CurrentUser() user: User,
    @Param('storeId') storeId: string,
    @Body() dto: SetStoreDirectFulfilmentDto,
  ) {
    return this.storesService.setDirectFulfilmentEnabled(
      user.companyId,
      storeId,
      dto.enabled,
    );
  }

  // How riders confirm a delivery at this store: tap, photo or code.
  @Get(':storeId/delivery-proof')
  @SetMetadata('permissions', ['stores.read'])
  getStoreDeliveryProof(
    @CurrentUser() user: User,
    @Param('storeId') storeId: string,
  ) {
    return this.storesService.getDeliveryProof(user.companyId, storeId);
  }

  @Patch(':storeId/delivery-proof')
  @SetMetadata('permissions', ['stores.update'])
  setStoreDeliveryProof(
    @CurrentUser() user: User,
    @Param('storeId') storeId: string,
    @Body() dto: SetStoreDeliveryProofDto,
  ) {
    return this.storesService.setDeliveryProof(
      user.companyId,
      storeId,
      dto.mode,
    );
  }

  @Get(':storeId')
  @SetMetadata('permissions', ['stores.read'])
  getStoreById(@CurrentUser() user: User, @Param('storeId') storeId: string) {
    return this.storesService.getStoreById(user.companyId, storeId);
  }

  @Patch(':storeId')
  @SetMetadata('permissions', ['stores.update'])
  updateStore(
    @CurrentUser() user: User,
    @Param('storeId') storeId: string,
    @Body() dto: UpdateStoreDto,
    @Ip() ip: string,
  ) {
    return this.storesService.updateStore(
      user.companyId,
      storeId,
      dto,
      user,
      ip,
    );
  }

  @Delete(':storeId')
  @SetMetadata('permissions', ['stores.delete'])
  deleteStore(
    @CurrentUser() user: User,
    @Param('storeId') storeId: string,
    @Ip() ip: string,
  ) {
    return this.storesService.deleteStore(user.companyId, storeId, user, ip);
  }

  // --------------------------------------------------------------------------
  // Store Domains
  // --------------------------------------------------------------------------

  @Get(':storeId/domains')
  @SetMetadata('permissions', ['stores.read'])
  getStoreDomains(
    @CurrentUser() user: User,
    @Param('storeId') storeId: string,
  ) {
    return this.storesService.getStoreDomains(user.companyId, storeId);
  }

  // Small "View store" surface for mobile/admin home screens — just the
  // resolved public URL rather than the full domains payload.
  @Get(':storeId/public-url')
  @SetMetadata('permissions', ['stores.read'])
  getPrimaryStoreUrl(
    @CurrentUser() user: User,
    @Param('storeId') storeId: string,
  ) {
    return this.storesService.getPrimaryStoreUrl(user.companyId, storeId);
  }

  @Patch(':storeId/domains')
  @SetMetadata('permissions', ['stores.manage_domains'])
  updateStoreDomains(
    @CurrentUser() user: User,
    @Param('storeId') storeId: string,
    @Body() dto: UpdateStoreDomainsDto,
    @Ip() ip: string,
  ) {
    return this.storesService.updateStoreDomains(
      user.companyId,
      storeId,
      dto.domains,
      user,
      ip,
    );
  }
}
