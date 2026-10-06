import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import { DemoStoresService } from 'src/domains/companies/wipe/demo-stores.service';
import { PlatformAdminGuard } from './platform-admin.guard';
import { WipeStoreDto } from './dto/wipe-store.dto';

/**
 * Stores from the support app's side: for now, the demo stores, and
 * wiping them once they've done their job. Platform-only, behind the
 * shared internal key.
 */
@Controller('platform/stores')
@UseGuards(PlatformAdminGuard)
export class PlatformStoresController extends BaseController {
  constructor(private readonly demoStores: DemoStoresService) {
    super();
  }

  /** The stores in SalesCenta's demo company. */
  @Get('demo')
  listDemoStores() {
    return this.demoStores.listDemoStores();
  }

  /**
   * Deletes a demo store, its data, its files and any login made just for
   * it. Can't be undone.
   */
  @Post(':id/wipe')
  wipeDemoStore(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: WipeStoreDto,
  ) {
    return this.demoStores.wipeDemoStore(id, dto.confirmSlug, dto.wipedBy);
  }
}
