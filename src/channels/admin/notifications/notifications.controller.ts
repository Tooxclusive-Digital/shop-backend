import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { CurrentUser } from '../common/decorator/current-user.decorator';
import { User } from 'src/domains/iam/types/user.type';
import { NotificationsService } from 'src/domains/notification/in-app/notifications.service';
import { DeviceTokensService } from 'src/domains/notification/push/device-tokens.service';
import { RegisterDeviceTokenDto } from './dto/register-device-token.dto';
import { UnregisterDeviceTokenDto } from './dto/unregister-device-token.dto';
import { AnnouncementsService } from 'src/domains/platform/services/announcements.service';
import { RealtimeNotificationsService } from 'src/domains/notification/realtime/realtime-notifications.service';
import { PusherAuthDto } from './dto/pusher-auth.dto';

/**
 * The bell's store (the admin sends the one selected). Anything that isn't
 * a store id means every store, as before: it only ever narrows what the
 * person can already see.
 */
function storeIdOrNone(storeId: string | undefined): string | undefined {
  return storeId && /^[0-9a-f-]{36}$/i.test(storeId) ? storeId : undefined;
}

@Controller('notifications')
@UseGuards(JwtAuthGuard)
export class NotificationsController extends BaseController {
  constructor(
    private readonly notifications: NotificationsService,
    private readonly deviceTokens: DeviceTokensService,
    private readonly announcements: AnnouncementsService,
    private readonly realtime: RealtimeNotificationsService,
  ) {
    super();
  }

  // --- Platform announcements -------------------------------------------
  // Read side of platform-wide announcements. They live alongside
  // notifications for the merchant even though they are stored separately:
  // notifications are per-company operational events, announcements are one
  // message sent to everyone (see announcements.schema.ts).

  @Get('announcements')
  async listAnnouncements(@CurrentUser() user: User) {
    return this.announcements.listForUser(user.id);
  }

  @Get('announcements/unread-count')
  async announcementsUnreadCount(@CurrentUser() user: User) {
    return this.announcements.unreadCount(user.id);
  }

  @Patch('announcements/:id/read')
  async markAnnouncementRead(
    @CurrentUser() user: User,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.announcements.markAsRead(id, user.id);
  }

  @Get()
  async list(
    @CurrentUser() user: User,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
    @Query('storeId') storeId?: string,
  ) {
    return this.notifications.list({
      companyId: user.companyId,
      userId: user.id,
      storeId: storeIdOrNone(storeId),
      limit: Number(limit ?? 20),
      offset: Number(offset ?? 0),
    });
  }

  @Get('unread-count')
  async unreadCount(
    @CurrentUser() user: User,
    @Query('storeId') storeId?: string,
  ) {
    return this.notifications.unreadCount({
      companyId: user.companyId,
      userId: user.id,
      storeId: storeIdOrNone(storeId),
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
  async markAllAsRead(
    @CurrentUser() user: User,
    @Query('storeId') storeId?: string,
  ) {
    return this.notifications.markAllAsRead({
      companyId: user.companyId,
      userId: user.id,
      storeId: storeIdOrNone(storeId),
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

  // --- Pusher channel auth ------------------------------------------------
  // Standard Pusher private-channel auth flow: the client asks its own
  // backend to sign the subscription, and we only sign channels that
  // actually belong to this JWT-verified user's company. The channel name
  // itself encodes company (and optionally store) — a channel for another
  // company is rejected outright rather than silently scoped down, since
  // a client asking for one at all indicates a bug or tampering, not a
  // legitimate request to narrow.
  @Post('pusher/auth')
  async pusherAuth(@CurrentUser() user: User, @Body() dto: PusherAuthDto) {
    if (!this.realtime.isKnownPrivateChannel(dto.channel_name)) {
      throw new BadRequestException('Unknown channel');
    }

    const expectedPrefix = `private-company-${user.companyId}`;
    const storePrefix = `${expectedPrefix}-store-`;
    if (
      dto.channel_name !== expectedPrefix &&
      !dto.channel_name.startsWith(storePrefix)
    ) {
      throw new BadRequestException('Not authorized for this channel');
    }
    // A store's channel carries that store's notifications, so only people
    // with access to the store may listen to it.
    if (
      dto.channel_name.startsWith(storePrefix) &&
      !(await this.notifications.hasStoreAccess(
        user.id,
        dto.channel_name.slice(storePrefix.length),
      ))
    ) {
      throw new BadRequestException('Not authorized for this channel');
    }

    return this.realtime.authorizeChannel(dto.socket_id, dto.channel_name);
  }
}
