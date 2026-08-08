import { Module } from '@nestjs/common';
import { StorefrontAppointmentsController } from './appointments.controller';

@Module({
  controllers: [StorefrontAppointmentsController],
})
export class StorefrontAppointmentsModule {}
