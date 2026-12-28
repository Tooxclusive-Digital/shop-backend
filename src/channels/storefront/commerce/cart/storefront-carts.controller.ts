import {
  Body,
  Controller,
  Get,
  Ip,
  Param,
  Patch,
  Post,
  Delete,
  Query,
  UseGuards,
  Req,
  Res,
} from '@nestjs/common';
import { FastifyReply } from 'fastify';
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import {
  CreateCartDto,
  AddCartItemDto,
  UpdateCartItemDto,
  ApplyDiscountCodeDto,
} from './dto';
import { CartService } from 'src/domains/commerce/cart/cart.service';
import { AbandonedCartService } from 'src/domains/commerce/cart/services/abandoned-cart.service';
import { StorefrontGuard } from '../../common/guard/storefront.guard';
import { CurrentStoreId } from '../../common/decorators/current-store.decorator';
import { CartTokenGuard } from '../../common/guard/cart-token.guard';
import { CustomerJwtGuard } from '../../common/guard/customer-jwt.guard';
import { CurrentCustomer } from '../../common/decorators/current-customer.decorator';
import { AuthCustomer } from '../../common/types/customers';
import { CurrentCompanyId } from '../../common/decorators/current-company-id.decorator';
import { SampleShopService } from 'src/domains/storefront-config/services/sample-shop.service';

@Controller('/storefront/carts')
@UseGuards(StorefrontGuard)
export class StorefrontCartController extends BaseController {
  constructor(
    private readonly cartService: CartService,
    private readonly abandonedCartService: AbandonedCartService,
    private readonly samples: SampleShopService,
  ) {
    super();
  }

  @Get('recover')
  async recoverCart(
    @CurrentCompanyId() companyId: string,
    @Query('token') token: string,
  ) {
    return this.abandonedCartService.recoverByToken(token, companyId);
  }

  private attachRotatedCartToken(req: any, reply: FastifyReply) {
    if (req?.cartTokenRotated && req?.cartToken) {
      reply.header('x-cart-token', String(req.cartToken));
      reply.header('Access-Control-Expose-Headers', 'x-cart-token');
    }
  }

  // ----------------- Carts -----------------
  @Post()
  async createGuestCart(
    @CurrentCompanyId() companyId: string,
    @CurrentStoreId() storeId: string,
    @Body() dto: CreateCartDto,
    @Ip() ip: string,
    @Res() reply: FastifyReply,
  ) {
    const cart = await this.cartService.createCart(
      companyId,
      storeId,
      dto,
      undefined,
      ip,
    );

    // If you return guestRefreshToken only once, you can optionally set it as a header too,
    // but most people just return it in JSON and the Next route stores it in httpOnly cookie.
    return reply.send(cart);
  }

  @UseGuards(CartTokenGuard)
  @Get(':cartId')
  async getCart(
    @Req() req: any,
    @Res() reply: FastifyReply,
    @CurrentCompanyId() companyId: string,
    @CurrentStoreId() storeId: string,
    @Param('cartId') cartId: string,
  ) {
    this.attachRotatedCartToken(req, reply);
    const cart = await this.cartService.getCart(companyId, storeId, cartId);
    return reply.send(cart);
  }

  @UseGuards(CartTokenGuard)
  @Get(':cartId/items')
  async items(
    @Req() req: any,
    @Res() reply: FastifyReply,
    @CurrentCompanyId() companyId: string,
    @CurrentStoreId() storeId: string,
    @Param('cartId') cartId: string,
  ) {
    this.attachRotatedCartToken(req, reply);
    const items = await this.cartService.getCartItems(
      companyId,
      storeId,
      cartId,
    );
    return reply.send(items);
  }

  // ----------------- Items -----------------
  // A basket can be filled in any shop, samples included; what a shop that
  // isn't selling refuses is the checkout (ShopOpenGuard).
  @UseGuards(CartTokenGuard)
  @Post(':cartId/items')
  async addItem(
    @Req() req: any,
    @Res() reply: FastifyReply,
    @CurrentCompanyId() companyId: string,
    @CurrentStoreId() storeId: string,
    @Param('cartId') cartId: string,
    @Body() dto: AddCartItemDto,
    @Ip() ip: string,
  ) {
    this.attachRotatedCartToken(req, reply);
    const updated = await this.cartService.addItem(
      companyId,
      storeId,
      cartId,
      dto,
      undefined,
      ip,
      await this.samples.sourceFor(req),
    );
    return reply.send(updated);
  }

  @UseGuards(CartTokenGuard)
  @Post(':cartId/bundle-items')
  async addBundleItem(
    @Req() req: any,
    @Res() reply: FastifyReply,
    @CurrentCompanyId() companyId: string,
    @CurrentStoreId() storeId: string,
    @Param('cartId') cartId: string,
    @Body()
    dto: {
      bundleProductId: string;
      quantity: number;
      // `quantity`: units of that variant per bundle (one pick per unit).
      selections: {
        componentProductId: string;
        variantId: string;
        quantity?: number;
      }[];
    },
    @Ip() ip: string,
  ) {
    this.attachRotatedCartToken(req, reply);
    const updated = await this.cartService.addBundleItem(
      companyId,
      storeId,
      cartId,
      dto,
      undefined,
      ip,
      await this.samples.sourceFor(req),
    );
    return reply.send(updated);
  }

  @UseGuards(CartTokenGuard)
  @Patch(':cartId/items/:cartItemId')
  async updateItemQty(
    @Req() req: any,
    @Res() reply: FastifyReply,
    @CurrentCompanyId() companyId: string,
    @CurrentStoreId() storeId: string,
    @Param('cartId') cartId: string,
    @Param('cartItemId') cartItemId: string,
    @Body() dto: UpdateCartItemDto,
    @Ip() ip: string,
  ) {
    this.attachRotatedCartToken(req, reply);
    const updated = await this.cartService.updateItemQuantity(
      companyId,
      storeId,
      cartId,
      cartItemId,
      dto,
      undefined,
      ip,
    );
    return reply.send(updated);
  }

  @UseGuards(CartTokenGuard)
  @Delete(':cartId/items/:cartItemId')
  async removeItem(
    @Req() req: any,
    @Res() reply: FastifyReply,
    @CurrentCompanyId() companyId: string,
    @CurrentStoreId() storeId: string,
    @Param('cartId') cartId: string,
    @Param('cartItemId') cartItemId: string,
    @Ip() ip: string,
  ) {
    this.attachRotatedCartToken(req, reply);
    const updated = await this.cartService.removeItem(
      companyId,
      storeId,
      cartId,
      cartItemId,
      undefined,
      ip,
    );
    return reply.send(updated);
  }

  // ----------------- Discount codes -----------------
  @UseGuards(CartTokenGuard)
  @Post(':cartId/discount-code')
  async applyDiscountCode(
    @Req() req: any,
    @Res() reply: FastifyReply,
    @CurrentCompanyId() companyId: string,
    @CurrentStoreId() storeId: string,
    @Param('cartId') cartId: string,
    @Body() dto: ApplyDiscountCodeDto,
    @Ip() ip: string,
  ) {
    this.attachRotatedCartToken(req, reply);
    const guestToken =
      req.cartToken ??
      req.headers?.['x-cart-token'] ??
      req.headers?.['X-Cart-Token'];
    const updated = await this.cartService.applyDiscountCode(
      companyId,
      storeId,
      cartId,
      dto.code,
      { guestToken: guestToken ? String(guestToken) : null },
      undefined,
      ip,
    );
    return reply.send(updated);
  }

  @UseGuards(CartTokenGuard)
  @Delete(':cartId/discount-code')
  async removeDiscountCode(
    @Req() req: any,
    @Res() reply: FastifyReply,
    @CurrentCompanyId() companyId: string,
    @CurrentStoreId() storeId: string,
    @Param('cartId') cartId: string,
    @Ip() ip: string,
  ) {
    this.attachRotatedCartToken(req, reply);
    const updated = await this.cartService.removeDiscountCode(
      companyId,
      storeId,
      cartId,
      undefined,
      ip,
    );
    return reply.send(updated);
  }

  // Claim a cart
  @UseGuards(CustomerJwtGuard, CartTokenGuard)
  @Post('claim')
  async claimCart(
    @Req() req: any,
    @Res() reply: FastifyReply,
    @CurrentCompanyId() companyId: string,
    @CurrentStoreId() storeId: string,
    @CurrentCustomer() customer: AuthCustomer,
    @Ip() ip: string,
  ) {
    // If guard refreshed access token, surface it
    this.attachRotatedCartToken(req, reply);

    const cartToken =
      req.cartToken ??
      req.headers?.['x-cart-token'] ??
      req.headers?.['X-Cart-Token'];

    const result = await this.cartService.claimGuestCart(
      companyId,
      storeId,
      customer.id,
      String(cartToken ?? ''),
      undefined,
      ip,
    );

    return reply.send(result);
  }
}
