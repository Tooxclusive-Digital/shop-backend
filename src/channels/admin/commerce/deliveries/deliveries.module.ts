import { Module } from '@nestjs/common';
import { DeliveriesModule } from 'src/domains/commerce/deliveries/deliveries.module';
import { DeliveriesController } from './deliveries.controller';

@Module({
  imports: [DeliveriesModule],
  controllers: [DeliveriesController],
})
export class AdminDeliveriesModule {}
