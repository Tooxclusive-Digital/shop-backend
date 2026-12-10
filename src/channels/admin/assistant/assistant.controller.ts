import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Ip,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
  BadRequestException,
} from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { CurrentUser } from '../common/decorator/current-user.decorator';
import { User } from 'src/domains/iam/types/user.type';
import { AssistantChatService } from 'src/domains/assistant/services/assistant-chat.service';
import { ChatMessageDto } from './dto/chat-message.dto';
import { HistoryQueryDto } from './dto/history-query.dto';
import { isAllowedOrigin } from 'src/infrastructure/cors/is-allowed-origin';
import { RateMessageDto } from './dto/rate-message.dto';
import { AssistantActionsService } from 'src/domains/assistant/actions/assistant-actions.service';
import {
  AssistantVoiceService,
  MAX_VOICE_BYTES,
} from 'src/domains/assistant/services/assistant-voice.service';

// Open to every role. What Zuri can read depends on the person: see
// assistant-tool-access.ts.
@Controller('admin/assistant')
@UseGuards(JwtAuthGuard)
export class AssistantController extends BaseController {
  constructor(
    private readonly assistantChat: AssistantChatService,
    private readonly actions: AssistantActionsService,
    private readonly voice: AssistantVoiceService,
  ) {
    super();
  }

  /**
   * A spoken command as text, for the merchant to check and send
   * (workspace/docs/assistant-voice/plan.md). Multipart: the clip in
   * `audio`; the store in the query. The audio isn't kept.
   */
  @Post('transcribe')
  @HttpCode(200)
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  async transcribe(
    @CurrentUser() user: User,
    @Query('storeId', new ParseUUIDPipe()) storeId: string,
    @Req() req: FastifyRequest,
  ) {
    if (!req.isMultipart?.()) {
      throw new BadRequestException(
        'Send the recording as multipart/form-data.',
      );
    }
    const file = await req.file({ limits: { fileSize: MAX_VOICE_BYTES } });
    if (!file || file.fieldname !== 'audio') {
      throw new BadRequestException('The recording goes in the "audio" field.');
    }
    let audio: Buffer;
    try {
      audio = await file.toBuffer();
    } catch {
      throw new BadRequestException(
        'The recording is too long: keep it under a minute.',
      );
    }
    return this.voice.transcribe(user.companyId, storeId, audio, file.mimetype);
  }

  // A change the assistant proposed, as its card shows it. Only the person
  // who asked can see or act on it; the change itself is checked against
  // their role again when they confirm (AssistantActionsService).
  @Get('actions/:id')
  getAction(@CurrentUser() user: User, @Param('id', ParseUUIDPipe) id: string) {
    return this.actions.get(id, user);
  }

  @Post('actions/:id/confirm')
  @HttpCode(200)
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  confirmAction(
    @CurrentUser() user: User,
    @Param('id', ParseUUIDPipe) id: string,
    @Ip() ip: string,
    @Headers('user-agent') userAgent?: string,
  ) {
    return this.actions.confirm(id, { user, ip, userAgent });
  }

  @Post('actions/:id/cancel')
  @HttpCode(200)
  cancelAction(
    @CurrentUser() user: User,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.actions.cancel(id, user);
  }

  @Post('actions/:id/undo')
  @HttpCode(200)
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  undoAction(
    @CurrentUser() user: User,
    @Param('id', ParseUUIDPipe) id: string,
    @Ip() ip: string,
    @Headers('user-agent') userAgent?: string,
  ) {
    return this.actions.undo(id, { user, ip, userAgent });
  }

  // For clients that don't know about chats (the app): the latest chat
  // from the last 24 hours.
  @Get('history')
  getHistory(@CurrentUser() user: User, @Query() query: HistoryQueryDto) {
    return this.assistantChat.getHistory(
      user.companyId,
      query.storeId,
      user.id,
    );
  }

  /** This person's chats in the store, newest first (the last 90 days). */
  @Get('sessions')
  listChats(@CurrentUser() user: User, @Query() query: HistoryQueryDto) {
    return this.assistantChat.listChats(user.companyId, query.storeId, user.id);
  }

  /** One of their chats, with its turns. */
  @Get('sessions/:id')
  getChat(
    @CurrentUser() user: User,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: HistoryQueryDto,
  ) {
    return this.assistantChat.getChat(
      user.companyId,
      query.storeId,
      user.id,
      id,
    );
  }

  @Post('chat')
  // ThrottlerGuard must be applied explicitly here — ThrottlerModule.forRoot
  // in app.module.ts only registers limits, it isn't bound as a global
  // APP_GUARD anywhere in this codebase, so @Throttle alone is a no-op
  // without this.
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  chat(@CurrentUser() user: User, @Body() dto: ChatMessageDto) {
    return this.assistantChat.chat(
      user.companyId,
      dto.storeId,
      user.id,
      user.permissions,
      dto.message,
      dto.channel ?? 'web',
      dto.pageContext,
      {
        sessionId: dto.sessionId,
        newSession: dto.newSession,
        cards: dto.cards,
        person: { firstName: user.firstName, role: user.role },
        locationId: dto.locationId,
      },
    );
  }

  @Post('feedback')
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  async rateMessage(@CurrentUser() user: User, @Body() dto: RateMessageDto) {
    const ok = await this.assistantChat.rateMessage(
      user.companyId,
      dto.logId,
      dto.rating,
    );
    return { success: ok };
  }

  @Post('chat/stream')
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async chatStream(
    @CurrentUser() user: User,
    @Body() dto: ChatMessageDto,
    @Res() reply: FastifyReply,
  ): Promise<void> {
    // Writing through reply.raw bypasses Fastify's normal send pipeline,
    // which is where @fastify/cors (wired up via app.enableCors() in
    // main.ts) attaches its headers via an onSend hook — so without this,
    // the browser has no Access-Control-Allow-* headers on the actual POST
    // response (even though the preflight OPTIONS succeeds) and silently
    // aborts the fetch. Mirror whatever origin Fastify's CORS plugin would
    // have allowed.
    const origin = reply.request.headers.origin;
    if (origin && isAllowedOrigin(origin)) {
      reply.raw.setHeader('Access-Control-Allow-Origin', origin);
      reply.raw.setHeader('Access-Control-Allow-Credentials', 'true');
      reply.raw.setHeader('Vary', 'Origin');
    }

    reply.raw.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    });

    try {
      for await (const event of this.assistantChat.chatStream(
        user.companyId,
        dto.storeId,
        user.id,
        user.permissions,
        dto.message,
        dto.channel ?? 'web',
        dto.pageContext,
        {
          sessionId: dto.sessionId,
          newSession: dto.newSession,
          cards: dto.cards,
          person: { firstName: user.firstName, role: user.role },
          locationId: dto.locationId,
        },
      )) {
        reply.raw.write(`data: ${JSON.stringify(event)}\n\n`);
      }
      reply.raw.write('data: [DONE]\n\n');
    } catch (err) {
      reply.raw.write(
        `data: ${JSON.stringify({ error: err instanceof Error ? err.message : 'stream failed' })}\n\n`,
      );
    } finally {
      reply.raw.end();
    }
  }
}
