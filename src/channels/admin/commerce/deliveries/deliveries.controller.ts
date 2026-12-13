import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  SetMetadata,
  UseGuards,
} from '@nestjs/common';
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import { User } from 'src/domains/iam/types/user.type';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { PlanGuard } from '../../common/guards/plan.guard';
import { RequirePlanFeature } from '../../common/decorator/require-plan-feature.decorator';
import { CurrentUser } from '../../common/decorator/current-user.decorator';
import { DeliveriesService } from 'src/domains/commerce/deliveries/deliveries.service';
import { courierChoice } from 'src/domains/commerce/deliveries/tracking/couriers';
import {
  AssignDeliveryDto,
  CancelDeliveryDto,
  DeliverDto,
  DeliverWithCodeDto,
  DeliverWithoutCodeDto,
  FailDeliveryDto,
  GoOutDto,
  ListDeliveriesQuery,
  ProofUploadDto,
} from './dto/deliveries.dto';

/**
 * Deliveries by the company's own riders (docs/deliveries/plan.md). Riders
 * (deliveries.take) work their own; managers (deliveries.manage) assign,
 * cancel and see every location. Same plan as Dispatches.
 */
@Controller('deliveries')
@UseGuards(JwtAuthGuard, PlanGuard)
@RequirePlanFeature('deliveries')
export class DeliveriesController extends BaseController {
  constructor(private readonly deliveries: DeliveriesService) {
    super();
  }

  @Get()
  @SetMetadata('permissions', ['deliveries.read'])
  list(@CurrentUser() user: User, @Query() q: ListDeliveriesQuery) {
    return this.deliveries.list(user, {
      tab: q.tab ?? 'new',
      storeId: q.storeId,
      riderId: q.riderId,
    });
  }

  // The order page's panel. Static routes before :id.
  @Get('order/:orderId')
  @SetMetadata('permissions', ['orders.read'])
  forOrder(
    @CurrentUser() user: User,
    @Param('orderId', ParseUUIDPipe) orderId: string,
  ) {
    return this.deliveries.getForOrder(user, orderId);
  }

  /** Couriers to offer, with names typed under Other before. */
  @Get('couriers')
  @SetMetadata('permissions', ['deliveries.manage'])
  couriers(@CurrentUser() user: User) {
    return this.deliveries.couriersFor(user.companyId);
  }

  @Post('order/:orderId/start')
  @SetMetadata('permissions', ['deliveries.manage'])
  start(
    @CurrentUser() user: User,
    @Param('orderId', ParseUUIDPipe) orderId: string,
  ) {
    return this.deliveries.start(user, orderId);
  }

  @Get(':id')
  @SetMetadata('permissions', ['deliveries.read'])
  get(@CurrentUser() user: User, @Param('id', ParseUUIDPipe) id: string) {
    return this.deliveries.get(user, id);
  }

  @Get(':id/riders')
  @SetMetadata('permissions', ['deliveries.manage'])
  riders(@CurrentUser() user: User, @Param('id', ParseUUIDPipe) id: string) {
    return this.deliveries.ridersFor(user, id);
  }

  @Post(':id/claim')
  @SetMetadata('permissions', ['deliveries.take'])
  claim(@CurrentUser() user: User, @Param('id', ParseUUIDPipe) id: string) {
    return this.deliveries.claim(user, id);
  }

  /** Back to the queue: the rider who has it, or a manager. */
  @Post(':id/release')
  @SetMetadata('permissions', ['deliveries.read'])
  release(@CurrentUser() user: User, @Param('id', ParseUUIDPipe) id: string) {
    return this.deliveries.release(user, id);
  }

  /** The rider taking it (claims it if nobody has), or a manager sending
   * it out with someone. */
  @Post(':id/out')
  @SetMetadata('permissions', ['deliveries.read'])
  goOut(
    @CurrentUser() user: User,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: GoOutDto,
  ) {
    return this.deliveries.goOut(user, id, {
      riderId: dto.riderId ?? null,
      riderName: dto.riderName ?? null,
      courier: courierChoice(dto),
    });
  }

  /** Delivered, for a delivery with no code (tap or photo). */
  @Post(':id/delivered')
  @SetMetadata('permissions', ['deliveries.read'])
  delivered(
    @CurrentUser() user: User,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: DeliverDto,
  ) {
    return this.deliveries.deliver(user, id, dto);
  }

  /** The rider who has it, or a manager. */
  @Post(':id/resend-code')
  @SetMetadata('permissions', ['deliveries.read'])
  resendCode(
    @CurrentUser() user: User,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.deliveries.resendCode(user, id);
  }

  @Post(':id/deliver')
  @SetMetadata('permissions', ['deliveries.take'])
  deliver(
    @CurrentUser() user: User,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: DeliverWithCodeDto,
  ) {
    return this.deliveries.deliverWithCode(user, id, dto.code.trim());
  }

  @Post(':id/proof-upload-url')
  @SetMetadata('permissions', ['deliveries.take'])
  proofUploadUrl(
    @CurrentUser() user: User,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ProofUploadDto,
  ) {
    return this.deliveries.proofUploadUrl(user, id, dto);
  }

  @Post(':id/deliver-without-code')
  @SetMetadata('permissions', ['deliveries.take'])
  deliverWithoutCode(
    @CurrentUser() user: User,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: DeliverWithoutCodeDto,
  ) {
    return this.deliveries.deliverWithoutCode(user, id, dto);
  }

  @Post(':id/fail')
  @SetMetadata('permissions', ['deliveries.take'])
  fail(
    @CurrentUser() user: User,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: FailDeliveryDto,
  ) {
    return this.deliveries.fail(user, id, dto);
  }

  @Post(':id/assign')
  @SetMetadata('permissions', ['deliveries.manage'])
  assign(
    @CurrentUser() user: User,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AssignDeliveryDto,
  ) {
    return this.deliveries.assign(
      user,
      id,
      dto.riderId ?? null,
      dto.riderName ?? null,
      courierChoice(dto),
    );
  }

  @Post(':id/cancel')
  @SetMetadata('permissions', ['deliveries.manage'])
  cancel(
    @CurrentUser() user: User,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CancelDeliveryDto,
  ) {
    return this.deliveries.cancel(user, id, dto.note);
  }

  @Post(':id/review')
  @SetMetadata('permissions', ['deliveries.manage'])
  review(@CurrentUser() user: User, @Param('id', ParseUUIDPipe) id: string) {
    return this.deliveries.review(user, id);
  }
}
