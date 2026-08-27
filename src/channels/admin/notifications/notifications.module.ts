import { Module } from '@nestjs/common';
import { NotificationModule } from 'src/domains/notification/notification.module';
import { PlatformModule } from 'src/domains/platform/platform.module';
import { NotificationsController } from './notifications.controller';

@Module({
  imports: [NotificationModule, PlatformModule],
  controllers: [NotificationsController],
  providers: [],
})
export class NotificationsModule {}
