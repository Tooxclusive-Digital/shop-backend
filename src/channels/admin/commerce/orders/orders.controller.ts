import {
  Controller,
  Get,
  Param,
  Post,
  Query,
  UseGuards,
  SetMetadata,
  Body,
  Ip,
  Patch,
  Delete,
  Headers,
  ParseUUIDPipe,
} from '@nestjs/common';
import { customerAsAppAddress } from 'src/domains/commerce/orders/customer-as-app-address';
import { actorInAppMessage } from 'src/domains/commerce/orders/actor-in-app-message';
import {
  appVersionAtLeast,
  isBrowser,
  isLegacyApp,
} from 'src/infrastructure/app-version/app-version';
import { User } from 'src/domains/iam/types/user.type';
import { ListOrdersDto } from './dto/list-orders.dto';
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import { UpdateManualOrderItemDto } from './dto/update-manual-order-item.dto';
import { AddManualOrderItemDto } from './dto/add-manual-order-item.dto';
import { AddManualOrderCustomItemDto } from './dto/add-manual-order-custom-item.dto';
import { UpdateManualOrderCustomItemDto } from './dto/update-manual-order-custom-item.dto';
import { CreateManualOrderDto } from './dto/create-manual-order.dto';
import { SetOrderDeliveryDto } from './dto/set-order-delivery.dto';
import { SetOrderChannelDto } from './dto/set-order-channel.dto';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { PlanGuard } from '../../common/guards/plan.guard';
import { RequirePlanFeature } from '../../common/decorator/require-plan-feature.decorator';
import {
  OrdersService,
  type OrderLocationScope,
} from 'src/domains/commerce/orders/orders.service';
import { ALL_LOCATIONS_PERMISSION } from 'src/domains/auth/services/user-locations.service';
import { OrderEditsService } from 'src/domains/commerce/orders/order-edits.service';
import { LocationAccessService } from 'src/domains/iam/location-access/location-access.service';
import { ManualOrdersService } from 'src/domains/commerce/orders/manual-orders.service';
import { CurrentUser } from '../../common/decorator/current-user.decorator';
import { OrderDispatchService } from 'src/domains/commerce/orders/order-dispatch.service';
import {
  CancelDispatchDto,
  ConfirmDispatchDto,
  RequestDispatchDto,
} from './dto/request-dispatch.dto';
import { RefundsService } from 'src/domains/commerce/orders/refunds.service';
import { CreateRefundDto } from './dto/create-refund.dto';
import { ReturnsService } from 'src/domains/commerce/orders/returns.service';
import { CreateReturnDto } from './dto/create-return.dto';
import { ExchangeStockDto, ProcessReturnDto } from './dto/process-return.dto';

/**
 * Which orders a request may see: people see their own locations' orders
 * (docs/location-access/plan.md). locations.all sees every one, and so
 * does an app that doesn't send its version (1.1.1 and the POS app, see
 * isLegacyApp).
 */
function orderScope(user: User, userAgent?: string): OrderLocationScope {
  if (isLegacyApp(userAgent)) return null;
  if (user.permissions?.includes(ALL_LOCATIONS_PERMISSION)) return null;
  return { userId: user.id };
}

@Controller('orders')
@UseGuards(JwtAuthGuard, PlanGuard)
@RequirePlanFeature('orders')
export class OrdersController extends BaseController {
  constructor(
    private readonly orders: OrdersService,
    private readonly manualOrdersService: ManualOrdersService,
    private readonly dispatch: OrderDispatchService,
    private readonly refunds: RefundsService,
    private readonly returnsService: ReturnsService,
    private readonly locationAccess: LocationAccessService,
    private readonly orderEdits: OrderEditsService,
  ) {
    super();
  }

  // ─────────────────────────────────────────────
  // Orders
  // ─────────────────────────────────────────────

  @Get()
  @SetMetadata('permissions', ['orders.read'])
  list(
    @CurrentUser() user: User,
    @Query() q: ListOrdersDto,
    @Headers('user-agent') userAgent?: string,
  ) {
    return this.orders.listOrders(
      user.companyId,
      q,
      orderScope(user, userAgent),
    );
  }

  // ✅ static routes before :id
  @Get('status-counts')
  @SetMetadata('permissions', ['orders.read'])
  getStatusCounts(
    @CurrentUser() user: User,
    @Query('storeId') storeId: string,
    @Headers('user-agent') userAgent?: string,
    @Query('locationId', new ParseUUIDPipe({ optional: true }))
    locationId?: string,
    @Query('customerId', new ParseUUIDPipe({ optional: true }))
    customerId?: string,
  ) {
    return this.orders.getStatusCounts(
      user.companyId,
      storeId,
      orderScope(user, userAgent),
      locationId,
      customerId,
    );
  }

  // ✅ static routes before :id
  @Get('dispatches')
  @SetMetadata('permissions', ['inventory.dispatches.read'])
  listDispatches(
    @CurrentUser() user: User,
    @Query('storeId') storeId: string,
    @Query('status') status?: 'pending' | 'dispatched' | 'cancelled',
  ) {
    return this.dispatch.listDispatches(user.companyId, storeId, status);
  }

  @Get('manual/:orderId/stock-check')
  @SetMetadata('permissions', ['orders.manual.create'])
  async checkStock(
    @Param('orderId') orderId: string,
    @CurrentUser() user: User,
  ) {
    return this.manualOrdersService.checkStockAvailability(
      user.companyId,
      orderId,
    );
  }

  // POS checkout/tax routes moved to POSController
  // (src/channels/pos/pos.controller.ts) — still the same /orders/
  // pos-checkout and /orders/pos-tax paths, just relocated so
  // offline-sync work has its own home. See that file's doc comment.

  // ✅ static routes before :id — 'returns' would otherwise be matched
  // as an :id value by the generic order routes below.
  // Phase 2 of docs/pos-gaps/refund-plan.md — Step 2, processing a
  // previously requested return: sets each line's disposition and
  // resolves it to a refund (via RefundsService) or no financial
  // outcome. 'exchange' resolution is rejected here — Phase 3.
  @Post('returns/:returnId/process')
  @SetMetadata('permissions', ['orders.refund'])
  async processReturn(
    @CurrentUser() user: User,
    @Param('returnId') returnId: string,
    @Ip() ip: string,
    @Body() body: ProcessReturnDto,
    @Headers('user-agent') userAgent?: string,
  ) {
    // Restocks only into the person's own locations.
    await this.locationAccess.assertCanActAt(
      user,
      userAgent,
      ...(body.items ?? []).map((i) => i.restockLocationId),
    );
    return this.returnsService.processReturn(
      user.companyId,
      returnId,
      body,
      user,
      ip,
    );
  }

  // Where an exchange's replacements are in stock, before it's confirmed.
  @Post('returns/:returnId/exchange-stock')
  @SetMetadata('permissions', ['orders.refund'])
  exchangeStock(
    @CurrentUser() user: User,
    @Param('returnId') returnId: string,
    @Body() body: ExchangeStockDto,
  ) {
    return this.returnsService.exchangeStock(
      user.companyId,
      returnId,
      body.items ?? [],
    );
  }

  @Get('returns/:returnId')
  @SetMetadata('permissions', ['orders.refund'])
  getReturn(@CurrentUser() user: User, @Param('returnId') returnId: string) {
    return this.returnsService.getReturn(user.companyId, returnId);
  }

  @Post('returns/:returnId/decline')
  @SetMetadata('permissions', ['orders.refund'])
  declineReturn(
    @CurrentUser() user: User,
    @Param('returnId') returnId: string,
    @Ip() ip: string,
    @Body() body: { note?: string },
  ) {
    return this.returnsService.declineReturn(
      user.companyId,
      returnId,
      user,
      ip,
      body?.note,
    );
  }

  @Post('returns/:returnId/cancel')
  @SetMetadata('permissions', ['orders.refund'])
  cancelReturn(
    @CurrentUser() user: User,
    @Param('returnId') returnId: string,
    @Ip() ip: string,
    @Body() body: { note?: string },
  ) {
    return this.returnsService.cancelReturn(
      user.companyId,
      returnId,
      user,
      ip,
      body?.note,
    );
  }

  @Get(':id')
  @SetMetadata('permissions', ['orders.read'])
  async get(
    @CurrentUser() user: User,
    @Param('id') id: string,
    @Headers('user-agent') userAgent?: string,
  ) {
    const order = await this.orders.getOrder(
      user.companyId,
      id,
      orderScope(user, userAgent),
    );
    // Browsers (the admin) read `customer` and each event's `actorName`
    // directly, and so does the app from 2.0.1. Older apps don't read
    // `actorName`, so they get who did each thing in the event's message.
    // Only 1.1.1 (no version sent) needs the customer put into the order's
    // address: 2.0.0 shows `customer` in its own section and the saved
    // address with a note of its own.
    if (isBrowser(userAgent) || appVersionAtLeast('2.0.1')) return order;
    return actorInAppMessage(
      isLegacyApp(userAgent) ? customerAsAppAddress(order) : order,
    );
  }

  @Get(':id/dispatch')
  @SetMetadata('permissions', ['inventory.dispatches.read'])
  getDispatch(@CurrentUser() user: User, @Param('id') id: string) {
    return this.dispatch.getDispatch(user.companyId, id);
  }

  // The dispatch page's stock warning: the same check the order page
  // makes, readable by whoever can see dispatches (Warehouse Staff have
  // no orders.manual.create).
  @Get(':id/dispatch/stock-check')
  @SetMetadata('permissions', ['inventory.dispatches.read'])
  dispatchStockCheck(@CurrentUser() user: User, @Param('id') id: string) {
    return this.manualOrdersService.checkStockAvailability(user.companyId, id);
  }

  @Get(':id/refunds')
  @SetMetadata('permissions', ['orders.refund'])
  listRefunds(@CurrentUser() user: User, @Param('id') id: string) {
    return this.refunds.listRefundsForOrder(user.companyId, id);
  }

  @Get(':id/returns')
  @SetMetadata('permissions', ['orders.refund'])
  listReturns(@CurrentUser() user: User, @Param('id') id: string) {
    return this.returnsService.listReturnsForOrder(user.companyId, id);
  }

  // ─────────────────────────────────────────────
  // Order actions
  // ─────────────────────────────────────────────

  @Post(':id/pay')
  @SetMetadata('permissions', ['orders.update'])
  pay(@CurrentUser() user: User, @Param('id') id: string) {
    return this.orders.markPaid(user.companyId, id, user, undefined);
  }

  @Post(':id/record-payment')
  @SetMetadata('permissions', ['orders.update'])
  recordPayment(
    @CurrentUser() user: User,
    @Param('id') id: string,
    @Body()
    dto: {
      amount: number;
      method:
        | 'bank_transfer'
        | 'cash'
        | 'pos'
        | 'card_manual'
        | 'other'
        | 'gateway'
        | 'store_credit';
      reference?: string;
      /** The account it went into; omitted, the store's default. */
      bankAccountId?: string | null;
      note?: string;
      /** Keep anything paid beyond the balance as store credit. */
      creditExtra?: boolean;
    },
  ) {
    return this.orders.recordPayment(user.companyId, id, dto, user.id);
  }

  // Dispatch, direct fulfilment or both for this order, and whether its
  // origin location has the stock now (a rolled-back dry run).
  @Get(':id/fulfilment-options')
  @SetMetadata('permissions', ['orders.read'])
  getFulfilmentOptions(@CurrentUser() user: User, @Param('id') id: string) {
    return this.orders.getFulfilmentOptions(user.companyId, id);
  }

  @Post(':id/fulfill')
  @SetMetadata('permissions', ['orders.update'])
  fulfill(
    @CurrentUser() user: User,
    @Param('id') id: string,
    @Ip() ip: string,
  ) {
    return this.orders.fulfillOrder(user.companyId, id, user, ip);
  }

  @Post(':id/cancel')
  @SetMetadata('permissions', ['orders.update'])
  cancel(
    @CurrentUser() user: User,
    @Param('id') id: string,
    @Ip() ip: string,
    @Body() body: { forceRefund?: boolean; refundNote?: string },
  ) {
    return this.orders.cancel(user.companyId, id, user, ip, body);
  }

  // Whole-order shortcut ahead of the Return object (Phase 2 of
  // docs/pos-gaps/refund-plan.md) — tags status as refunded and
  // returns stock, no line-item-level record. Kept as a fallback for
  // "just refund the whole thing" until the Phase 4 UI exists; prefer
  // POST :id/refunds below for anything partial.
  @Post(':id/refund')
  @SetMetadata('permissions', ['orders.refund'])
  refundFulfilledOrder(
    @CurrentUser() user: User,
    @Param('id') id: string,
    @Ip() ip: string,
    @Body() body: { note?: string },
  ) {
    return this.orders.refundFulfilledOrder(user.companyId, id, user, ip, body);
  }

  // Phase 1 of docs/pos-gaps/refund-plan.md — a proper line-item-aware
  // refund record. Does not call any payment gateway (decided against
  // Paystack refund-API integration, see docs/pos-gaps/refunds.md) —
  // the merchant has already refunded the customer manually; this
  // records what was refunded, restocks what's marked for restock, and
  // corrects the order's status/totals.
  @Post(':id/refunds')
  @SetMetadata('permissions', ['orders.refund'])
  createRefund(
    @CurrentUser() user: User,
    @Param('id') id: string,
    @Ip() ip: string,
    @Body() body: CreateRefundDto,
  ) {
    return this.refunds.createRefund(user.companyId, id, body, user, ip);
  }

  // Phase 2 of docs/pos-gaps/refund-plan.md — Step 1, logging a return.
  // Reserves the requested quantity against orderItems.returnedQuantity
  // so it can't be claimed by an overlapping return; nothing is
  // refunded or restocked yet — that's processReturn below, once the
  // items have actually been inspected.
  @Post(':id/returns')
  @SetMetadata('permissions', ['orders.refund'])
  requestReturn(
    @CurrentUser() user: User,
    @Param('id') id: string,
    @Ip() ip: string,
    @Body() body: CreateReturnDto,
  ) {
    return this.returnsService.requestReturn(
      user.companyId,
      id,
      body,
      user,
      ip,
    );
  }

  @Patch(':id/lay-buy')
  @SetMetadata('permissions', ['orders.update'])
  convertToLayBuy(
    @CurrentUser() user: User,
    @Param('id') id: string,
    @Ip() ip: string,
  ) {
    return this.orders.convertToLayBuy(user.companyId, id, user, ip);
  }

  @Patch(':orderId/customer-shipping')
  @SetMetadata('permissions', ['orders.update'])
  async updateCustomerAndShipping(
    @CurrentUser() user: User,
    @Param('orderId') orderId: string,
    @Body()
    dto: {
      customerId?: string;
      createCustomer?: {
        email: string;
        firstName?: string;
        lastName?: string;
        phone?: string;
      };
      shippingAddressId?: string;
      billingAddressId?: string | null;
      shippingRateId?: string | null;
    },
    @Ip() ip: string,
  ) {
    const result = await this.orders.updateCustomerAndShipping(
      user.companyId,
      orderId,
      dto,
      user,
      ip,
    );

    await this.manualOrdersService.syncInvoiceCustomer(user.companyId, orderId);
    return result;
  }

  // Held to what's been paid, like items: on a paid order a lower fee
  // needs keepExtraAsCredit (the difference goes on store credit), a
  // higher one acceptOwing (it goes back to awaiting payment).
  @Patch(':id/shipping-fee')
  @SetMetadata('permissions', ['orders.update'])
  async updateShippingFee(
    @CurrentUser() user: User,
    @Param('id') id: string,
    @Body() body: { amount: number },
    @Ip() ip: string,
    @Query('keepExtraAsCredit') keepExtraAsCredit?: string,
    @Query('acceptOwing') acceptOwing?: string,
  ) {
    const { result, creditedMinor } = await this.orderEdits.editWithinPaid(
      user.companyId,
      id,
      user,
      (tx, ctx) =>
        this.orders.updateShippingFee(
          user.companyId,
          id,
          body.amount,
          user,
          ip,
          {
            tx,
            ...ctx,
          },
        ),
      {
        keepExtraAsCredit: keepExtraAsCredit === 'true',
        acceptOwing: acceptOwing === 'true',
        change: 'shipping',
      },
    );
    return { ...result, creditedMinor };
  }

  @Patch(':id/delivery')
  @SetMetadata('permissions', ['orders.update'])
  async setDelivery(
    @CurrentUser() user: User,
    @Param('id') id: string,
    @Body() body: SetOrderDeliveryDto,
    @Ip() ip: string,
    @Query('keepExtraAsCredit') keepExtraAsCredit?: string,
    @Query('acceptOwing') acceptOwing?: string,
  ) {
    // A paid order whose fee changes (Pickup drops it, a new fee raises
    // it) is held to what's been paid, as the shipping-fee editor is.
    if (await this.orders.deliveryChangesPaidFee(user.companyId, id, body)) {
      const { result, creditedMinor } = await this.orderEdits.editWithinPaid(
        user.companyId,
        id,
        user,
        (tx, ctx) =>
          this.orders.setDelivery(user.companyId, id, body, user, ip, {
            tx,
            ...ctx,
          }),
        {
          keepExtraAsCredit: keepExtraAsCredit === 'true',
          acceptOwing: acceptOwing === 'true',
          change: 'shipping',
        },
      );
      return { ...result.order, creditedMinor };
    }

    const { order, feeChanged } = await this.orders.setDelivery(
      user.companyId,
      id,
      body,
      user,
      ip,
    );
    if (feeChanged) {
      await this.manualOrdersService.syncInvoiceAfterItems(user.companyId, id, {
        actorUserId: user.id,
      });
    }
    return order;
  }

  /**
   * The sales channel of an order entered by hand, put right after the
   * sale. Website orders and till sales keep theirs.
   */
  @Patch(':id/channel')
  @SetMetadata('permissions', ['orders.update'])
  setChannel(
    @CurrentUser() user: User,
    @Param('id') id: string,
    @Body() body: SetOrderChannelDto,
    @Ip() ip: string,
  ) {
    return this.orders.setChannel(user.companyId, id, body.channel, user, ip);
  }

  @Patch(':id/origin-location')
  @SetMetadata('permissions', ['orders.update'])
  async changeOriginLocation(
    @CurrentUser() user: User,
    @Param('id') id: string,
    @Body() body: { locationId: string },
    @Ip() ip: string,
    @Headers('user-agent') userAgent?: string,
  ) {
    await this.locationAccess.assertCanActAt(user, userAgent, body.locationId);
    const result = await this.manualOrdersService.changeOriginLocation(
      user.companyId,
      id,
      body.locationId,
      user,
      ip,
    );
    await this.manualOrdersService.syncInvoiceAfterLocationChange(
      user.companyId,
      id,
    );
    return result;
  }

  /**
   * Holds a Payment First order's stock at its location, so it can't be
   * sold to anyone else before dispatch. Short stock doesn't refuse: what's
   * there is held and the rest comes back as shortfalls. Holding again
   * tops up after a restock.
   */
  @Post(':id/hold-stock')
  @SetMetadata('permissions', ['orders.update'])
  async holdStock(
    @CurrentUser() user: User,
    @Param('id') id: string,
    @Ip() ip: string,
    @Headers('user-agent') userAgent?: string,
  ) {
    const origin = await this.manualOrdersService.originLocationOf(
      user.companyId,
      id,
    );
    if (origin) {
      await this.locationAccess.assertCanActAt(user, userAgent, origin);
    }
    return this.manualOrdersService.holdStock(user.companyId, id, user, ip);
  }

  @Post(':id/release-stock')
  @SetMetadata('permissions', ['orders.update'])
  async releaseStock(
    @CurrentUser() user: User,
    @Param('id') id: string,
    @Ip() ip: string,
    @Headers('user-agent') userAgent?: string,
  ) {
    const origin = await this.manualOrdersService.originLocationOf(
      user.companyId,
      id,
    );
    if (origin) {
      await this.locationAccess.assertCanActAt(user, userAgent, origin);
    }
    return this.manualOrdersService.releaseStock(user.companyId, id, user, ip);
  }

  // ─────────────────────────────────────────────
  // Dispatch
  // ─────────────────────────────────────────────

  @Post(':id/request-dispatch')
  @SetMetadata('permissions', ['orders.update'])
  requestDispatch(
    @CurrentUser() user: User,
    @Param('id') id: string,
    @Ip() ip: string,
    @Body() dto: RequestDispatchDto,
  ) {
    return this.dispatch.requestDispatch(
      user.companyId,
      dto.storeId,
      id,
      { id: user.id, ip },
      dto.note,
    );
  }

  // Confirming says the goods have left, so only someone at the location
  // they leave from (the warehouse's own staff) can. A shop sends an online
  // order for dispatch; the warehouse confirms it.
  @Post(':id/confirm-dispatch')
  @SetMetadata('permissions', ['orders.read'])
  async confirmDispatch(
    @CurrentUser() user: User,
    @Param('id') id: string,
    @Ip() ip: string,
    @Body() dto: ConfirmDispatchDto,
    @Headers('user-agent') userAgent?: string,
  ) {
    const origin = await this.manualOrdersService.originLocationOf(
      user.companyId,
      id,
    );
    if (origin) {
      await this.locationAccess.assertCanActAt(user, userAgent, origin);
    }
    return this.dispatch.confirmDispatch(
      user.companyId,
      dto.storeId,
      id,
      { id: user.id, ip },
      dto.note,
    );
  }

  @Post(':id/cancel-dispatch')
  @SetMetadata('permissions', ['orders.update'])
  cancelDispatch(
    @CurrentUser() user: User,
    @Param('id') id: string,
    @Ip() ip: string,
    @Body() dto: CancelDispatchDto,
  ) {
    return this.dispatch.cancelDispatch(
      user.companyId,
      id,
      { id: user.id, ip },
      dto.note,
    );
  }

  // ─────────────────────────────────────────────
  // Manual orders
  // ─────────────────────────────────────────────

  @Post('manual')
  @SetMetadata('permissions', ['orders.manual.create'])
  async createManualOrder(
    @CurrentUser() user: User,
    @Body() dto: CreateManualOrderDto,
    @Ip() ip: string,
    @Headers('user-agent') userAgent?: string,
  ) {
    await this.locationAccess.assertCanActAt(
      user,
      userAgent,
      dto.originInventoryLocationId,
    );
    const order = await this.manualOrdersService.createManualOrder(
      user.companyId,
      dto,
      user,
      ip,
    );
    // Items picked on the create page: the invoice follows them, as it
    // does when they're added on the order page.
    if (dto.items?.length || dto.customItems?.length) {
      await this.manualOrdersService.syncInvoiceAfterItems(
        user.companyId,
        order.id,
      );
    }
    return order;
  }

  @Post('manual/items')
  @SetMetadata('permissions', ['orders.manual.edit'])
  async addItem(
    @CurrentUser() user: User,
    @Body() dto: AddManualOrderItemDto,
    @Ip() ip: string,
    @Query('acceptOwing') acceptOwing?: string,
  ) {
    // On a paid order, only with acceptOwing: it goes back to awaiting
    // payment for what the new item adds.
    const { result } = await this.orderEdits.editWithinPaid(
      user.companyId,
      dto.orderId,
      user,
      (tx, ctx) =>
        this.manualOrdersService.addItem(user.companyId, dto, false, user, ip, {
          tx,
          ...ctx,
        }),
      { acceptOwing: acceptOwing === 'true' },
    );
    return result;
  }

  @Post(':id/discount')
  @SetMetadata('permissions', ['orders.update'])
  async applyDiscount(
    @CurrentUser() user: User,
    @Param('id') id: string,
    @Body() body: { type: 'flat' | 'percent'; value: number },
    @Ip() ip: string,
    @Query('keepExtraAsCredit') keepExtraAsCredit?: string,
    @Query('acceptOwing') acceptOwing?: string,
  ) {
    // Held to what's been paid: a bigger discount on a paid (or part-paid)
    // order puts the difference on store credit; a smaller one on a paid
    // order has it owe the difference.
    const { result, creditedMinor } = await this.orderEdits.editWithinPaid(
      user.companyId,
      id,
      user,
      (tx, ctx) =>
        this.manualOrdersService.applyDiscount(
          user.companyId,
          id,
          body,
          user,
          ip,
          { tx, ...ctx },
        ),
      {
        keepExtraAsCredit: keepExtraAsCredit === 'true',
        acceptOwing: acceptOwing === 'true',
        change: 'discount',
      },
    );
    return { ...result, creditedMinor };
  }

  @Delete(':id/discount')
  @SetMetadata('permissions', ['orders.update'])
  async removeDiscount(
    @CurrentUser() user: User,
    @Param('id') id: string,
    @Ip() ip: string,
    @Query('acceptOwing') acceptOwing?: string,
  ) {
    // On a paid order, only with acceptOwing: it owes what the discount
    // took off.
    const { result } = await this.orderEdits.editWithinPaid(
      user.companyId,
      id,
      user,
      (tx, ctx) =>
        this.manualOrdersService.removeDiscount(user.companyId, id, user, ip, {
          tx,
          ...ctx,
        }),
      { acceptOwing: acceptOwing === 'true', change: 'discount' },
    );
    return result;
  }

  @Patch(':id/items/:itemId')
  @SetMetadata('permissions', ['orders.update'])
  async updateOrderItem(
    @CurrentUser() user: User,
    @Param('id') id: string,
    @Param('itemId') itemId: string,
    @Body() body: { quantity?: number; unitPrice?: number; name?: string },
    @Ip() ip: string,
    @Query('keepExtraAsCredit') keepExtraAsCredit?: string,
    @Query('acceptOwing') acceptOwing?: string,
  ) {
    const { creditedMinor } = await this.orderEdits.editWithinPaid(
      user.companyId,
      id,
      user,
      (tx, ctx) =>
        this.manualOrdersService.updateItem(
          user.companyId,
          { orderId: id, itemId, ...body } as any,
          user,
          ip,
          { tx, ...ctx },
        ),
      {
        keepExtraAsCredit: keepExtraAsCredit === 'true',
        acceptOwing: acceptOwing === 'true',
      },
    );
    return { ok: true, creditedMinor };
  }

  @Delete(':id/items/:itemId')
  @SetMetadata('permissions', ['orders.update'])
  async removeOrderItem(
    @CurrentUser() user: User,
    @Param('id') id: string,
    @Param('itemId') itemId: string,
    @Ip() ip: string,
    @Query('keepExtraAsCredit') keepExtraAsCredit?: string,
  ) {
    // On a paid order, only with keepExtraAsCredit: the item comes off and
    // its value goes on the customer's store credit.
    const { creditedMinor } = await this.orderEdits.editWithinPaid(
      user.companyId,
      id,
      user,
      (tx, ctx) =>
        this.manualOrdersService.removeItem(
          user.companyId,
          id,
          itemId,
          user,
          ip,
          {
            tx,
            ...ctx,
          },
        ),
      { keepExtraAsCredit: keepExtraAsCredit === 'true' },
    );
    return { ok: true, creditedMinor };
  }

  @Post(':id/custom-items')
  @SetMetadata('permissions', ['orders.update'])
  async addOrderCustomItem(
    @CurrentUser() user: User,
    @Param('id') id: string,
    @Body() dto: AddManualOrderCustomItemDto,
    @Ip() ip: string,
    @Query('acceptOwing') acceptOwing?: string,
  ) {
    const { result } = await this.orderEdits.editWithinPaid(
      user.companyId,
      id,
      user,
      (tx, ctx) =>
        this.manualOrdersService.addCustomItem(
          user.companyId,
          { orderId: id, ...dto },
          user,
          ip,
          { tx, ...ctx },
        ),
      { acceptOwing: acceptOwing === 'true' },
    );
    return result;
  }

  @Patch(':id/custom-items/:itemId')
  @SetMetadata('permissions', ['orders.update'])
  async updateOrderCustomItem(
    @CurrentUser() user: User,
    @Param('id') id: string,
    @Param('itemId') itemId: string,
    @Body() dto: UpdateManualOrderCustomItemDto,
    @Ip() ip: string,
    @Query('keepExtraAsCredit') keepExtraAsCredit?: string,
    @Query('acceptOwing') acceptOwing?: string,
  ) {
    const { creditedMinor } = await this.orderEdits.editWithinPaid(
      user.companyId,
      id,
      user,
      (tx, ctx) =>
        this.manualOrdersService.updateCustomItem(
          user.companyId,
          { orderId: id, itemId, ...dto },
          user,
          ip,
          { tx, ...ctx },
        ),
      {
        keepExtraAsCredit: keepExtraAsCredit === 'true',
        acceptOwing: acceptOwing === 'true',
      },
    );
    return { ok: true, creditedMinor };
  }

  @Delete(':id/custom-items/:itemId')
  @SetMetadata('permissions', ['orders.update'])
  async removeOrderCustomItem(
    @CurrentUser() user: User,
    @Param('id') id: string,
    @Param('itemId') itemId: string,
    @Ip() ip: string,
    @Query('keepExtraAsCredit') keepExtraAsCredit?: string,
  ) {
    const { creditedMinor } = await this.orderEdits.editWithinPaid(
      user.companyId,
      id,
      user,
      (tx, ctx) =>
        this.manualOrdersService.removeCustomItem(
          user.companyId,
          id,
          itemId,
          user,
          ip,
          { tx, ...ctx },
        ),
      { keepExtraAsCredit: keepExtraAsCredit === 'true' },
    );
    return { ok: true, creditedMinor };
  }

  @Patch('manual/items/:itemId')
  @SetMetadata('permissions', ['orders.manual.edit'])
  updateItem(
    @CurrentUser() user: User,
    @Param('itemId') itemId: string,
    @Body() dto: UpdateManualOrderItemDto,
    @Ip() ip: string,
  ) {
    return this.manualOrdersService.updateItem(
      user.companyId,
      { ...dto, itemId },
      user,
      ip,
    );
  }

  @Delete('manual/:orderId')
  @SetMetadata('permissions', ['orders.manual.delete'])
  async deleteManual(
    @CurrentUser() user: User,
    @Param('orderId') orderId: string,
    @Ip() ip: string,
  ) {
    return this.manualOrdersService.deleteManualOrder(
      user.companyId,
      orderId,
      user,
      ip,
    );
  }

  @Patch('manual/:orderId/submit-for-payment')
  @SetMetadata('permissions', ['orders.manual.edit'])
  async submitForPayment(
    @CurrentUser() user: User,
    @Param('orderId') orderId: string,
    @Ip() ip: string,
  ) {
    return this.manualOrdersService.submitForPayment(
      user.companyId,
      orderId,
      user,
      ip,
    );
  }
}
