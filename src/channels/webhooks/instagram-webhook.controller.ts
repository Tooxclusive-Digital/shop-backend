import {
  Controller,
  ForbiddenException,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Logger,
  Post,
  Query,
  Req,
  Res,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { timingSafeEqual } from 'node:crypto';
import type { FastifyReply } from 'fastify';
import { metaApp } from 'src/domains/inbox/instagram/instagram.config';
import { signedByMeta } from 'src/domains/inbox/instagram/instagram-events';
import { InstagramInboundService } from 'src/domains/inbox/instagram/instagram-inbound.service';

function same(a: string, b: string) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/**
 * Instagram DMs from Meta (workspace/docs/social-inbox/instagram.md). Each
 * call is checked against Meta's signature, put on a queue and answered:
 * Meta never waits for what happens to it. A call we can't take is refused,
 * so Meta sends it again, for up to 36 hours.
 *
 * Not a BaseController: Meta reads the bare answer, not our envelope.
 */
@Controller('webhooks/instagram')
export class InstagramWebhookController {
  private readonly logger = new Logger(InstagramWebhookController.name);

  constructor(private readonly inbound: InstagramInboundService) {}

  /** Meta checks the address is ours when it's saved on the app. */
  @Get()
  verify(
    @Query('hub.mode') mode: string,
    @Query('hub.verify_token') token: string,
    @Query('hub.challenge') challenge: string,
    @Res() reply: FastifyReply,
  ) {
    const expected = process.env.META_WEBHOOK_VERIFY_TOKEN?.trim();
    if (
      !expected ||
      mode !== 'subscribe' ||
      !same(String(token ?? ''), expected)
    ) {
      throw new ForbiddenException();
    }
    return reply.type('text/plain').send(String(challenge ?? ''));
  }

  @Post()
  @HttpCode(HttpStatus.OK)
  async receive(
    @Req() req: { rawBody?: Buffer; body?: unknown },
    @Headers('x-hub-signature-256') signature: string | undefined,
  ) {
    const { secret } = metaApp();
    if (!secret) {
      this.logger.error('META_APP_SECRET is not set: Instagram call refused');
      throw new ServiceUnavailableException();
    }
    if (!req.rawBody?.length || !signedByMeta(req.rawBody, signature, secret)) {
      this.logger.warn('Instagram webhook call with a wrong signature');
      throw new UnauthorizedException();
    }
    await this.inbound.receive(req.body);
    return 'EVENT_RECEIVED';
  }
}
