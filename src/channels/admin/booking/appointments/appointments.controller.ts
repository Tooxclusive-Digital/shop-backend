import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Ip,
  Param,
  Patch,
  Post,
  Query,
  SetMetadata,
  UseGuards,
} from '@nestjs/common';
import { User } from 'src/channels/admin/common/types/user.type';
import { RescheduleAppointmentDto } from './dto/reschedule-appointment.dto';
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import { AppointmentsService } from 'src/domains/booking/services/appointments.service';
import { AvailabilitySlotsService } from 'src/domains/booking/services/availability-slots.service';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { CurrentUser } from '../../common/decorator/current-user.decorator';
import {
  UpdateAppointmentStatusDto,
  UpdateAppointmentPaymentStatusDto,
  CreateAppointmentAdminDto,
} from './dto';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

@Controller('booking')
@UseGuards(JwtAuthGuard)
export class AppointmentsController extends BaseController {
  constructor(
    private readonly appointmentsService: AppointmentsService,
    private readonly availabilityService: AvailabilitySlotsService,
  ) {
    super();
  }

  // Powers the manual-booking flow in admin — same slot rules
  // (buffers, lead time, overlap protection) as the storefront.
  @Get('appointments/availability')
  @SetMetadata('permissions', ['bookings.appointments.create'])
  async getAvailability(
    @CurrentUser() user: User,
    @Query('storeId') storeId: string,
    @Query('serviceId') serviceId: string,
    @Query('date') date: string,
  ) {
    if (!date || !DATE_RE.test(date)) {
      throw new BadRequestException(
        'date query param is required, format YYYY-MM-DD',
      );
    }

    return this.availabilityService.getAvailableSlots(
      user.companyId,
      storeId,
      serviceId,
      date,
    );
  }

  @Get('appointments')
  @SetMetadata('permissions', ['bookings.appointments.read'])
  async list(
    @CurrentUser() user: User,
    @Query('storeId') storeId: string,
    @Query('resourceId') resourceId?: string,
    @Query('status') status?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.appointmentsService.list(user.companyId, storeId, {
      resourceId,
      status,
      from: from ? new Date(from) : undefined,
      to: to ? new Date(to) : undefined,
    });
  }

  @Get('appointments/:appointmentId')
  @SetMetadata('permissions', ['bookings.appointments.read'])
  async getById(
    @CurrentUser() user: User,
    @Param('appointmentId') appointmentId: string,
  ) {
    return this.appointmentsService.getById(user.companyId, appointmentId);
  }

  // Manual booking, created by staff — reuses the same availability rules
  // (buffers, lead time, overlap protection) as the storefront flow.
  @Post('appointments')
  @SetMetadata('permissions', ['bookings.appointments.create'])
  async create(
    @CurrentUser() user: User,
    @Body() dto: CreateAppointmentAdminDto,
    @Ip() ip: string,
  ) {
    return this.appointmentsService.create(
      user.companyId,
      dto.storeId,
      { ...dto, source: 'admin' },
      ip,
      user.id,
    );
  }

  @Patch('appointments/:appointmentId/status')
  @SetMetadata('permissions', ['bookings.appointments.update'])
  async updateStatus(
    @CurrentUser() user: User,
    @Param('appointmentId') appointmentId: string,
    @Body() dto: UpdateAppointmentStatusDto,
    @Ip() ip: string,
  ) {
    return this.appointmentsService.updateStatus(
      user.companyId,
      appointmentId,
      dto,
      user,
      ip,
    );
  }

  /**
   * Move an appointment to a new time, and optionally a new staff member.
   * Merchant-initiated only.
   */
  @Patch('appointments/:appointmentId/reschedule')
  @SetMetadata('permissions', ['bookings.appointments.update'])
  async reschedule(
    @CurrentUser() user: User,
    @Param('appointmentId') appointmentId: string,
    @Body() dto: RescheduleAppointmentDto,
    @Ip() ip: string,
  ) {
    return this.appointmentsService.reschedule(
      user.companyId,
      appointmentId,
      dto,
      user,
      ip,
    );
  }

  @Patch('appointments/:appointmentId/payment-status')
  @SetMetadata('permissions', ['bookings.appointments.update'])
  async updatePaymentStatus(
    @CurrentUser() user: User,
    @Param('appointmentId') appointmentId: string,
    @Body() dto: UpdateAppointmentPaymentStatusDto,
    @Ip() ip: string,
  ) {
    return this.appointmentsService.updatePaymentStatus(
      user.companyId,
      appointmentId,
      dto,
      user,
      ip,
    );
  }
}
