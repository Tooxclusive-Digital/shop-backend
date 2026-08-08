import {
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
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import { AppointmentsService } from 'src/domains/booking/services/appointments.service';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { CurrentUser } from '../../common/decorator/current-user.decorator';
import { UpdateAppointmentStatusDto, CreateAppointmentAdminDto } from './dto';

@Controller('booking')
@UseGuards(JwtAuthGuard)
export class AppointmentsController extends BaseController {
  constructor(private readonly appointmentsService: AppointmentsService) {
    super();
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
}
