import {
  Body,
  Controller,
  Delete,
  Get,
  Patch,
  Post,
  Param,
  Query,
  UseGuards,
} from '@nestjs/common';
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { CurrentUser } from '../common/decorator/current-user.decorator';
import { User } from 'src/channels/admin/common/types/user.type';
import { NotificationsService } from 'src/domains/notification/in-app/notifications.service';
import { DeviceTokensService } from 'src/domains/notification/push/device-tokens.service';
import { RegisterDeviceTokenDto } from './dto/register-device-token.dto';
import { UnregisterDeviceTokenDto } from './dto/unregister-device-token.dto';

@Controller('notifications')
@UseGuards(JwtAuthGuard)
export class NotificationsController extends BaseController {
  constructor(
    private readonly notifications: NotificationsService,
    private readonly deviceTokens: DeviceTokensService,
  ) {
    super();
  }

  @Get()
  async list(
    @CurrentUser() user: User,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    return this.notifications.list({
      companyId: user.companyId,
      userId: user.id,
      limit: Number(limit ?? 20),
      offset: Number(offset ?? 0),
    });
  }

  @Get('unread-count')
  async unreadCount(@CurrentUser() user: User) {
    return this.notifications.unreadCount({
      companyId: user.companyId,
      userId: user.id,
    });
  }

  @Patch(':id/read')
  async markAsRead(@CurrentUser() user: User, @Param('id') id: string) {
    return this.notifications.markAsRead({
      notificationId: id,
      companyId: user.companyId,
    });
  }

  @Patch('read-all')
  async markAllAsRead(@CurrentUser() user: User) {
    return this.notifications.markAllAsRead({
      companyId: user.companyId,
      userId: user.id,
    });
  }

  @Post('device-tokens')
  async registerDeviceToken(
    @CurrentUser() user: User,
    @Body() dto: RegisterDeviceTokenDto,
  ) {
    return this.deviceTokens.register({
      userId: user.id,
      companyId: user.companyId,
      token: dto.token,
      platform: dto.platform,
    });
  }

  @Delete('device-tokens')
  async unregisterDeviceToken(@Body() dto: UnregisterDeviceTokenDto) {
    return this.deviceTokens.unregister(dto.token);
  }
}
