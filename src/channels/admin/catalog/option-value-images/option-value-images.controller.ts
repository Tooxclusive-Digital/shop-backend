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
import { OptionValueImagesService } from 'src/domains/catalog/services/option-value-images.service';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { CurrentUser } from '../../common/decorator/current-user.decorator';
import { ReplaceOptionValueImagesDto } from './dto';

/**
 * Which of a product's photos belong to which option value — the five
 * Navy shots, the five Clay shots.
 *
 * Nested under the product because the tagging has no meaning apart
 * from one, and because both the option value and the images are
 * verified to belong to it. No storeId: the product already carries it.
 *
 * Permissions piggyback on products.*, like specs — this is only
 * reachable from product work.
 */
@Controller('catalog/products/:productId/option-value-images')
@UseGuards(JwtAuthGuard)
export class OptionValueImagesController extends BaseController {
  constructor(private readonly optionValueImages: OptionValueImagesService) {
    super();
  }

  /** Every tagged image for the product, keyed by option value id. */
  @Get()
  @SetMetadata('permissions', ['products.read'])
  async list(@CurrentUser() user: User, @Param('productId') productId: string) {
    return this.optionValueImages.listForProduct(user.companyId, productId);
  }

  /**
   * PUT, not PATCH: the admin edits one value's list and saves it
   * whole, so the request is the complete set for that value. An empty
   * array clears it.
   */
  @Put(':optionValueId')
  @SetMetadata('permissions', ['products.update'])
  async replace(
    @CurrentUser() user: User,
    @Param('productId') productId: string,
    @Param('optionValueId') optionValueId: string,
    @Body() dto: ReplaceOptionValueImagesDto,
    @Ip() ip: string,
  ) {
    return this.optionValueImages.replaceForOptionValue(
      user.companyId,
      productId,
      { optionValueId, imageIds: dto.imageIds },
      user,
      ip,
    );
  }
}
