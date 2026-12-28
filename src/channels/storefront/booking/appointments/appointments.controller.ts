import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Ip,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import { AppointmentsService } from 'src/domains/booking/services/appointments.service';
import { BookingCheckoutService } from 'src/domains/booking/services/booking-checkout.service';
import { BookingPaymentsService } from 'src/domains/booking/services/booking-payments.service';
import { BookingEmailVerificationService } from 'src/domains/booking/services/booking-email-verification.service';
import { StoresService } from 'src/domains/commerce/stores/stores.service';
import { StorefrontGuard } from '../../common/guard/storefront.guard';
import { CurrentCompanyId } from '../../common/decorators/current-company-id.decorator';
import { CurrentStoreId } from '../../common/decorators/current-store.decorator';
import {
  CreateAppointmentDto,
  CancelAppointmentDto,
  StartBookingCheckoutDto,
  StartBookingPaymentDto,
  StartBookingRequestDto,
  SendBookingVerificationDto,
  VerifyBookingEmailDto,
} from './dto';
import { ShopOpenGuard } from '../../common/guard/shop-open.guard';

@Controller('storefront-appointments')
@UseGuards(StorefrontGuard)
export class StorefrontAppointmentsController extends BaseController {
  constructor(
    private readonly appointmentsService: AppointmentsService,
    private readonly bookingCheckout: BookingCheckoutService,
    private readonly bookingPayments: BookingPaymentsService,
    private readonly emailVerification: BookingEmailVerificationService,
    private readonly stores: StoresService,
  ) {
    super();
  }

  // Free/no-payment booking flow — unaffected by booking-checkout.
  // Auto-confirms immediately unless the store has opted into
  // booking.require_merchant_approval, in which case it becomes a
  // pending approval request instead (see AppointmentsService.create).
  @UseGuards(ShopOpenGuard)
  @Post()
  async create(
    @CurrentCompanyId() companyId: string,
    @CurrentStoreId() storeId: string,
    @Body() dto: CreateAppointmentDto,
  ) {
    // A store that takes payment to book never books unpaid.
    await this.bookingCheckout.assertInstantBookingAllowed(companyId, storeId);
    return this.appointmentsService.create(
      companyId,
      storeId,
      { ...dto, source: 'storefront' },
      undefined,
      undefined,
      false, // requiresPayment
      undefined,
      true, // checkApprovalSetting — storefront-facing booking
    );
  }

  // Holds the slot (appointment status 'pending', no order/payment created)
  // and returns a WhatsApp deep link so the guest can message the merchant
  // to arrange payment/confirmation directly. The merchant confirms the
  // appointment and creates an order manually from the admin dashboard.
  @UseGuards(ShopOpenGuard)
  @Post('checkout')
  async startCheckout(
    @CurrentCompanyId() companyId: string,
    @CurrentStoreId() storeId: string,
    @Body() dto: StartBookingCheckoutDto,
    @Ip() ip: string,
  ) {
    return this.bookingCheckout.start(companyId, { ...dto, storeId }, ip);
  }

  // Pay to book (the booking themes): holds the slot for 30 minutes and
  // starts a Paystack payment. Returns the access code for the popup.
  @UseGuards(ShopOpenGuard)
  @Post('pay')
  async startPayment(
    @CurrentCompanyId() companyId: string,
    @CurrentStoreId() storeId: string,
    @Body() dto: StartBookingPaymentDto,
    @Ip() ip: string,
  ) {
    const { callbackUrl, ...booking } = dto;
    return this.bookingPayments.start(
      companyId,
      { ...booking, storeId },
      { callbackUrl },
      ip,
    );
  }

  // Book without paying online (the booking themes): by bank transfer,
  // holding the slot for a day with a pending payment to send proof
  // against, or as a WhatsApp request the merchant accepts or declines.
  @UseGuards(ShopOpenGuard)
  @Post('request')
  async requestBooking(
    @CurrentCompanyId() companyId: string,
    @CurrentStoreId() storeId: string,
    @Body() dto: StartBookingRequestDto,
    @Ip() ip: string,
  ) {
    const { method, ...booking } = dto;
    return this.bookingPayments.request(
      companyId,
      { ...booking, storeId },
      method,
      ip,
    );
  }

  // The guest's browser asks after Paystack's popup closes; confirms the
  // booking when the payment has landed.
  @Get('pay/:attemptId')
  async paymentStatus(
    @CurrentCompanyId() companyId: string,
    @CurrentStoreId() storeId: string,
    @Param('attemptId', ParseUUIDPipe) attemptId: string,
  ) {
    return this.bookingPayments.status(companyId, storeId, attemptId);
  }

  // Step 2 -> 3 of the booking wizard: sends a 6-digit code to the email
  // the guest just entered. Mandatory, no skip — see
  // BookingCheckoutService.start()'s enforcement of the resulting flag.
  @Post('send-verification')
  async sendVerification(
    @CurrentCompanyId() companyId: string,
    @CurrentStoreId() storeId: string,
    @Body() dto: SendBookingVerificationDto,
  ) {
    const store = await this.stores
      .getStoreById(companyId, storeId)
      .catch(() => null);

    await this.emailVerification.sendCode(
      companyId,
      storeId,
      dto.guestEmail,
      store?.name,
    );

    return { sent: true };
  }

  @Post('verify-email')
  async verifyEmail(
    @CurrentCompanyId() companyId: string,
    @CurrentStoreId() storeId: string,
    @Body() dto: VerifyBookingEmailDto,
  ) {
    return this.emailVerification.verifyCode(
      companyId,
      storeId,
      dto.guestEmail,
      dto.code,
    );
  }

  // Requires the guest email as proof of ownership — an appointment id
  // alone is not sufficient to view someone else's booking details.
  @Get(':appointmentId')
  async getById(
    @CurrentCompanyId() companyId: string,
    @Param('appointmentId') appointmentId: string,
    @Query('email') email: string,
  ) {
    if (!email) {
      throw new BadRequestException('email query param is required');
    }

    const appointment = await this.appointmentsService.getById(
      companyId,
      appointmentId,
    );

    if (appointment.guestEmail.toLowerCase() !== email.toLowerCase()) {
      throw new BadRequestException('Email does not match this appointment');
    }

    return appointment;
  }

  @Post(':appointmentId/cancel')
  async cancel(
    @CurrentCompanyId() companyId: string,
    @Param('appointmentId') appointmentId: string,
    @Body() dto: CancelAppointmentDto,
  ) {
    return this.appointmentsService.cancelByGuest(
      companyId,
      appointmentId,
      dto.guestEmail,
      dto.reason,
    );
  }
}
