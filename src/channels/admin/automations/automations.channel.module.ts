import { Module } from '@nestjs/common';
import { AutomationsModule } from 'src/domains/automations/automations.module';
import { AutomationsController } from './automations.controller';

@Module({
  imports: [AutomationsModule],
  controllers: [AutomationsController],
})
export class AdminAutomationsModule {}
