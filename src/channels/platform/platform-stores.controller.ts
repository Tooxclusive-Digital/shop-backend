import {
  Body,
  Controller,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import { DemoStoreWipeService } from 'src/domains/companies/wipe/demo-store-wipe.service';
import { PlatformAdminGuard } from './platform-admin.guard';
import { WipeStoreDto } from './dto/wipe-store.dto';

/**
 * Stores from the support app's side: for now, wiping demo stores once
 * they've done their job. Platform-only, behind the shared internal key.
 */
@Controller('platform/stores')
@UseGuards(PlatformAdminGuard)
export class PlatformStoresController extends BaseController {
  constructor(private readonly wipe: DemoStoreWipeService) {
    super();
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
    return this.wipe.wipeDemoStore(id, dto.confirmSlug, dto.wipedBy);
  }
}
