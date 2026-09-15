import {
  Body,
  Controller,
  Get,
  Ip,
  Param,
  Put,
  SetMetadata,
  UseGuards,
} from '@nestjs/common';
import { User } from 'src/domains/iam/types/user.type';
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import { ProductSpecsService } from 'src/domains/catalog/services/product-specs.service';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { CurrentUser } from '../../common/decorator/current-user.decorator';
import { ReplaceProductSpecsDto } from './dto';

/**
 * A product's specifications.
 *
 * Nested under the product because a spec has no meaning apart from
 * one. No storeId: the product already carries it.
 *
 * Permissions piggyback on products.* — specs are only reachable from
 * product work, so a specs.* set would be noise.
 */
@Controller('catalog/products/:productId/specs')
@UseGuards(JwtAuthGuard)
export class ProductSpecsController extends BaseController {
  constructor(private readonly specs: ProductSpecsService) {
    super();
  }

  @Get()
  @SetMetadata('permissions', ['products.read'])
  async list(@CurrentUser() user: User, @Param('productId') productId: string) {
    return this.specs.listForProduct(user.companyId, productId);
  }

  /**
   * PUT, not PATCH: the admin edits a table and saves the whole set, so
   * the request is the complete list. An empty array clears them.
   */
  @Put()
  @SetMetadata('permissions', ['products.update'])
  async replace(
    @CurrentUser() user: User,
    @Param('productId') productId: string,
    @Body() dto: ReplaceProductSpecsDto,
    @Ip() ip: string,
  ) {
    return this.specs.replaceForProduct(
      user.companyId,
      productId,
      dto.specs,
      user,
      ip,
    );
  }
}
