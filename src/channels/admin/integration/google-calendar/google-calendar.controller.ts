// src/channels/admin/integration/google-calendar/google-calendar.controller.ts
//
// TEMPORARY: guarded with 'integrations.zoho.read'/'integrations.zoho.update'
// instead of the real 'integrations.google-calendar.read'/'.update' strings
// (already registered in permission-keys.ts) — reusing Zoho's so testing
// isn't blocked while the new permissions get seeded onto the Owner role.
// Swap back to the google-calendar.* strings once that's done.
import {
  Body,
  Controller,
  Delete,
  Get,
  Ip,
  Patch,
  Post,
  Query,
  Res,
  SetMetadata,
  UseGuards,
} from '@nestjs/common';
import type { User } from 'src/channels/admin/common/types/user.type';
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { CurrentUser } from '../../common/decorator/current-user.decorator';
import { GoogleCalendarService } from 'src/domains/integration/google-calendar/google-calendar.service';
import { GoogleCalendarOAuthService } from 'src/domains/integration/google-calendar/google-calendar-oauth.service';
import { CreateGoogleCalendarDto } from './dto/create-google-calendar.dto';
import { UpdateGoogleCalendarDto } from './dto/update-google-calendar.dto';
import { SetGoogleCalendarEnabledDto } from './dto/set-enabled.dto';
import { FastifyReply } from 'fastify';

@Controller('integrations/google-calendar')
export class GoogleCalendarController extends BaseController {
  constructor(
    private readonly googleCalendarService: GoogleCalendarService,
    private readonly googleCalendarOAuth: GoogleCalendarOAuthService,
  ) {
    super();
  }

  /**
   * GET /integrations/google-calendar/connect?storeId=xxx
   * returns { url }
   */
  @Get('connect')
  @UseGuards(JwtAuthGuard)
  @SetMetadata('permissions', ['integrations.zoho.update'])
  async connect(@CurrentUser() user: User, @Query('storeId') storeId: string) {
    const url = await this.googleCalendarOAuth.getConnectUrl({
      companyId: user.companyId,
      storeId,
      userId: user.id,
    });

    return { url };
  }

  /**
   * GET /integrations/google-calendar/callback?code=...&state=...
   * exchanges token, stores refresh token, closes the popup tab
   */
  @Get('callback')
  async callback(
    @Query('code') code: string,
    @Query('state') state: string,
    @Ip() ip: string,
    @Res() reply: FastifyReply,
  ) {
    await this.googleCalendarOAuth.handleCallback({ code, state, ip });

    const html = `<!doctype html><html><body>
    <script>
      try {
        if (window.opener && !window.opener.closed) {
          window.opener.postMessage({ type: "GOOGLE_CALENDAR_OAUTH_SUCCESS" }, "*");
        }
      } catch (e) {}
      setTimeout(() => window.close(), 200);
    </script>
    Google Calendar connected. You can close this tab.
  </body></html>`;

    return reply.type('text/html').send(html); // Fastify API
  }

  /* ---------------------------------- */
  /* Admin (JWT)                         */
  /* ---------------------------------- */

  /**
   * Get Google Calendar connection for a store (admin)
   * GET /integrations/google-calendar/admin?storeId=xxx
   */
  @Get('admin')
  @UseGuards(JwtAuthGuard)
  @SetMetadata('permissions', ['integrations.zoho.read'])
  getAdmin(@CurrentUser() user: User, @Query('storeId') storeId: string) {
    return this.googleCalendarService.findForStore(user.companyId, storeId);
  }

  @Get('admin/enabled')
  @UseGuards(JwtAuthGuard)
  @SetMetadata('permissions', ['integrations.zoho.read'])
  isEnabled(@CurrentUser() user: User, @Query('storeId') storeId: string) {
    return this.googleCalendarService.isEnabled(user.companyId, storeId);
  }

  /**
   * Create/Upsert Google Calendar connection (admin) — manual token entry
   * path, mirrors Zoho's; the OAuth callback above is the normal path.
   * POST /integrations/google-calendar/admin?storeId=xxx
   */
  @Post('admin')
  @UseGuards(JwtAuthGuard)
  @SetMetadata('permissions', ['integrations.zoho.update'])
  upsertAdmin(
    @CurrentUser() user: User,
    @Query('storeId') storeId: string,
    @Body() dto: CreateGoogleCalendarDto,
    @Ip() ip: string,
  ) {
    return this.googleCalendarService.upsertForStore(
      user.companyId,
      storeId,
      dto,
      user,
      ip,
    );
  }

  /**
   * Patch Google Calendar connection (admin)
   * PATCH /integrations/google-calendar/admin?storeId=xxx
   */
  @Patch('admin')
  @UseGuards(JwtAuthGuard)
  @SetMetadata('permissions', ['integrations.zoho.update'])
  updateAdmin(
    @CurrentUser() user: User,
    @Query('storeId') storeId: string,
    @Body() dto: UpdateGoogleCalendarDto,
    @Ip() ip: string,
  ) {
    return this.googleCalendarService.updateForStore(
      user.companyId,
      storeId,
      dto,
      user,
      ip,
    );
  }

  /**
   * Enable/disable Google Calendar sync (admin)
   * PATCH /integrations/google-calendar/admin/enabled?storeId=xxx
   */
  @Patch('admin/enabled')
  @UseGuards(JwtAuthGuard)
  @SetMetadata('permissions', ['integrations.zoho.update'])
  setEnabledAdmin(
    @CurrentUser() user: User,
    @Query('storeId') storeId: string,
    @Body() dto: SetGoogleCalendarEnabledDto,
    @Ip() ip: string,
  ) {
    return this.googleCalendarService.setEnabled(
      user.companyId,
      storeId,
      dto.enabled,
      user,
      ip,
    );
  }

  /**
   * Delete Google Calendar connection (admin)
   * DELETE /integrations/google-calendar/admin?storeId=xxx
   */
  @Delete('admin')
  @UseGuards(JwtAuthGuard)
  @SetMetadata('permissions', ['integrations.zoho.update'])
  removeAdmin(
    @CurrentUser() user: User,
    @Query('storeId') storeId: string,
    @Ip() ip: string,
  ) {
    return this.googleCalendarService.remove(user.companyId, storeId, user, ip);
  }
}
