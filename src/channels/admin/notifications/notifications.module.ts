import { Module } from '@nestjs/common';
import { NotificationModule } from 'src/domains/notification/notification.module';
import { PlatformModule } from 'src/domains/platform/platform.module';
import { NotificationsController } from './notifications.controller';
import { NotificationPreferencesController } from './notification-preferences.controller';

@Module({
  imports: [NotificationModule, PlatformModule],
  controllers: [NotificationsController, NotificationPreferencesController],
  providers: [],
})
export class NotificationsModule {}
