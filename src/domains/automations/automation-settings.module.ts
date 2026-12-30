import { Module } from '@nestjs/common';
import { AutomationSettingsService } from './automation-settings.service';

@Module({
  providers: [AutomationSettingsService],
  exports: [AutomationSettingsService],
})
export class AutomationSettingsModule {}
