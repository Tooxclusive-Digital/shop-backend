import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import { AppointmentsService } from 'src/domains/booking/services/appointments.service';
import { StorefrontGuard } from '../../common/guard/storefront.guard';
import { CurrentCompanyId } from '../../common/decorators/current-company-id.decorator';
import { CurrentStoreId } from '../../common/decorators/current-store.decorator';
import { CreateAppointmentDto, CancelAppointmentDto } from './dto';

@Controller('storefront-appointments')
@UseGuards(StorefrontGuard)
export class StorefrontAppointmentsController extends BaseController {
  constructor(private readonly appointmentsService: AppointmentsService) {
    super();
  }

  @Post()
  async create(
    @CurrentCompanyId() companyId: string,
    @CurrentStoreId() storeId: string,
    @Body() dto: CreateAppointmentDto,
  ) {
    return this.appointmentsService.create(companyId, storeId, {
      ...dto,
      source: 'storefront',
    });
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
