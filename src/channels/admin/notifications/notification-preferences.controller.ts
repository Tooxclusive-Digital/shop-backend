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
  SetMetadata,
  UseGuards,
} from '@nestjs/common';
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { CurrentUser } from '../common/decorator/current-user.decorator';
import { User } from 'src/domains/iam/types/user.type';
import { NotificationPreferencesService } from 'src/domains/notification/preferences/notification-preferences.service';
import { isNotificationCategory } from 'src/domains/notification/preferences/notification-categories';
import { CompanySettingsService } from 'src/domains/company-settings/company-settings.service';
import { UpdateNotificationPreferenceDto } from './dto/update-notification-preference.dto';
import { AddStoreRecipientDto } from './dto/add-store-recipient.dto';

/**
 * Who gets which email and push: your own choices per category, and each
 * store's email list (the store's address plus anyone the merchant adds).
 */
@Controller('notifications')
@UseGuards(JwtAuthGuard)
export class NotificationPreferencesController extends BaseController {
  constructor(
    private readonly prefs: NotificationPreferencesService,
    private readonly companySettings: CompanySettingsService,
  ) {
    super();
  }

  /**
   * Your email and push choices, per category. Follow-ups only shows
   * while the company has the plugin, Chats once it has a sales agent
   * or a chat, and Deliveries to people who can see deliveries.
   */
  @Get('preferences')
  async getMine(@CurrentUser() user: User) {
    const [followUps, chats] = await Promise.all([
      this.companySettings.isPluginEnabled(user.companyId, 'follow_ups'),
      this.prefs.companyHasChats(user.companyId),
    ]);
    return this.prefs.getForUser(user.id, {
      hide: [
        ...(followUps ? [] : (['follow_ups'] as const)),
        ...(chats ? [] : (['chats'] as const)),
        ...(user.permissions?.includes('deliveries.read')
          ? []
          : (['deliveries'] as const)),
      ],
    });
  }

  @Patch('preferences/:category')
  updateMine(
    @CurrentUser() user: User,
    @Param('category') category: string,
    @Body() dto: UpdateNotificationPreferenceDto,
  ) {
    if (!isNotificationCategory(category)) {
      throw new BadRequestException('Unknown notification category');
    }
    return this.prefs.setForUser(user, category, dto);
  }

  /** Who else gets this store's emails, besides its own address. */
  @Get('stores/:storeId/recipients')
  @SetMetadata('permissions', ['stores.read'])
  listStoreRecipients(
    @CurrentUser() user: User,
    @Param('storeId', ParseUUIDPipe) storeId: string,
  ) {
    return this.prefs.listStoreRecipients(user.companyId, storeId);
  }

  @Post('stores/:storeId/recipients')
  @SetMetadata('permissions', ['stores.update'])
  addStoreRecipient(
    @CurrentUser() user: User,
    @Param('storeId', ParseUUIDPipe) storeId: string,
    @Body() dto: AddStoreRecipientDto,
  ) {
    return this.prefs.addStoreRecipient(user.companyId, storeId, dto);
  }

  @Delete('stores/:storeId/recipients/:recipientId')
  @SetMetadata('permissions', ['stores.update'])
  removeStoreRecipient(
    @CurrentUser() user: User,
    @Param('storeId', ParseUUIDPipe) storeId: string,
    @Param('recipientId', ParseUUIDPipe) recipientId: string,
  ) {
    return this.prefs.removeStoreRecipient(
      user.companyId,
      storeId,
      recipientId,
    );
  }
}
