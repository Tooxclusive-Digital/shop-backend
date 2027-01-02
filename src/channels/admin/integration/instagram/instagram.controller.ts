import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Post,
  Query,
  Res,
  SetMetadata,
  UseGuards,
} from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import type { User } from 'src/domains/iam/types/user.type';
import { InstagramConnectService } from 'src/domains/inbox/instagram/instagram-connect.service';
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import { CurrentUser } from '../../common/decorator/current-user.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import {
  ChooseInstagramDto,
  CompleteInstagramDto,
  InstagramStoreDto,
} from './dto/instagram.dto';

/**
 * Connecting a store's Instagram account to Chats. Seeing it takes
 * inbox.read; connecting and disconnecting take inbox.manage.
 */
@Controller('integrations/instagram')
export class InstagramController extends BaseController {
  constructor(private readonly instagram: InstagramConnectService) {
    super();
  }

  @Get('status')
  @UseGuards(JwtAuthGuard)
  @SetMetadata('permissions', ['inbox.read'])
  status(@CurrentUser() user: User, @Query() query: InstagramStoreDto) {
    return this.instagram.status(user.companyId, query.storeId);
  }

  /** Meta's sign-in page, to send the browser to. */
  @Get('connect')
  @UseGuards(JwtAuthGuard)
  @SetMetadata('permissions', ['inbox.manage'])
  async connect(@CurrentUser() user: User, @Query() query: InstagramStoreDto) {
    return { url: await this.instagram.connectUrl(user, query.storeId) };
  }

  /**
   * Where Meta sends the browser back. It carries no session, so nothing
   * is connected here: the admin is handed what Meta said, and finishes
   * signed in (POST complete). After the #, so the code never reaches a
   * server log or another site.
   */
  @Get('callback')
  callback(
    @Query('code') code: string | undefined,
    @Query('state') state: string | undefined,
    @Query('error') error: string | undefined,
    @Res() reply: FastifyReply,
  ) {
    const back = new URLSearchParams(
      code && state
        ? { instagram: 'signed-in', code, state }
        : // Closed or refused on Meta's page, or Meta had trouble.
          { instagram: error === 'access_denied' ? 'cancelled' : 'failed' },
    );
    const admin = (process.env.CLIENT_DASHBOARD_URL ?? '').replace(/\/+$/, '');
    return reply
      .header('Referrer-Policy', 'no-referrer')
      .redirect(`${admin}/settings/integrations#${back.toString()}`, 302);
  }

  @Post('complete')
  @HttpCode(200)
  @UseGuards(JwtAuthGuard)
  @SetMetadata('permissions', ['inbox.manage'])
  complete(@CurrentUser() user: User, @Body() dto: CompleteInstagramDto) {
    return this.instagram.complete(user, dto);
  }

  /** The account they chose, when they shared more than one. */
  @Post('choose')
  @HttpCode(200)
  @UseGuards(JwtAuthGuard)
  @SetMetadata('permissions', ['inbox.manage'])
  choose(@CurrentUser() user: User, @Body() dto: ChooseInstagramDto) {
    return this.instagram.choose(user, dto);
  }

  @Delete()
  @UseGuards(JwtAuthGuard)
  @SetMetadata('permissions', ['inbox.manage'])
  disconnect(@CurrentUser() user: User, @Query() query: InstagramStoreDto) {
    return this.instagram.disconnect(user, query.storeId);
  }
}
