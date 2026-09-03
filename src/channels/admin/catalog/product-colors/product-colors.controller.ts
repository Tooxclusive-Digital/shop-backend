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
import { User } from 'src/channels/admin/common/types/user.type';
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import { ProductColorsService } from 'src/domains/catalog/services/product-colors.service';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { CurrentUser } from '../../common/decorator/current-user.decorator';
import {
  BulkCreateProductColorsDto,
  CreateProductColorDto,
  UpdateProductColorDto,
} from './dto';

/**
 * The company's colour palette.
 *
 * Company-scoped, not store-scoped: companyId comes off the JWT, so
 * there is no storeId in any of these routes.
 *
 * Permissions piggyback on products.* rather than introducing a
 * colours.* set — the palette is only reachable from product work, and
 * every role that edits products needs it.
 */
@Controller('catalog/product-colors')
@UseGuards(JwtAuthGuard)
export class ProductColorsController extends BaseController {
  constructor(private readonly colors: ProductColorsService) {
    super();
  }

  /** The palette, each entry with the number of option values using it. */
  @Get()
  @SetMetadata('permissions', ['products.read'])
  async list(@CurrentUser() user: User) {
    return this.colors.listWithUsage(user.companyId);
  }

  /**
   * Creating a colour that already exists (case-insensitively) returns
   * the existing one with `created: false` rather than erroring — the
   * merchant asked for a colour they already own.
   */
  @Post()
  @SetMetadata('permissions', ['products.create'])
  async create(
    @CurrentUser() user: User,
    @Body() dto: CreateProductColorDto,
    @Ip() ip: string,
  ) {
    return this.colors.createColor(user.companyId, dto, user, ip);
  }

  /** Seeding a new palette, and reconciling colours from an import. */
  @Post('bulk')
  @SetMetadata('permissions', ['products.create'])
  async bulkCreate(
    @CurrentUser() user: User,
    @Body() dto: BulkCreateProductColorsDto,
    @Ip() ip: string,
  ) {
    return this.colors.bulkCreate(user.companyId, dto.colors, user, ip);
  }

  @Patch(':colorId')
  @SetMetadata('permissions', ['products.update'])
  async update(
    @CurrentUser() user: User,
    @Param('colorId') colorId: string,
    @Body() dto: UpdateProductColorDto,
    @Ip() ip: string,
  ) {
    return this.colors.updateColor(user.companyId, colorId, dto, user, ip);
  }

  /**
   * Soft delete. Products keep their reference, so a page using this
   * colour degrades to the name-matching fallback rather than breaking.
   */
  @Delete(':colorId')
  @SetMetadata('permissions', ['products.delete'])
  async remove(
    @CurrentUser() user: User,
    @Param('colorId') colorId: string,
    @Ip() ip: string,
  ) {
    return this.colors.deleteColor(user.companyId, colorId, user, ip);
  }
}
