import { Controller, Get, HttpCode, Post, Query, Res } from '@nestjs/common';
import { FastifyReply } from 'fastify';
import { CampaignUnsubscribeService } from 'src/domains/campaigns/services/campaign-unsubscribe.service';

function unsubscribePage(message: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Unsubscribe</title>
  <meta name="viewport" content="width=device-width, initial-scale=1" />
</head>
<body style="margin:0;padding:0;background:#f4f4f4;font-family:Helvetica Neue,Helvetica,Arial,sans-serif;">
  <div style="max-width:480px;margin:80px auto;background:#ffffff;padding:32px;text-align:center;border-radius:8px;">
    <p style="font-size:16px;color:#111111;margin:0;">${message}</p>
  </div>
</body>
</html>`;
}

// ── Public — reachable directly from email clients, no auth ──────
@Controller('unsubscribe')
export class UnsubscribeController {
  constructor(private readonly unsubscribe: CampaignUnsubscribeService) {}

  // GET — direct click from an email client, shows a confirmation page
  @Get()
  async unsubscribeViaGet(
    @Query('token') token: string,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    reply.header('Content-Type', 'text/html; charset=utf-8');

    if (!token) {
      return unsubscribePage('Missing or invalid unsubscribe link.');
    }

    try {
      await this.unsubscribe.unsubscribeByToken(token);
      return unsubscribePage(
        'You have successfully unsubscribed and will no longer receive marketing emails from us.',
      );
    } catch {
      return unsubscribePage(
        'This unsubscribe link is invalid or has expired.',
      );
    }
  }

  // POST — RFC 8058 one-click unsubscribe (Gmail/Outlook/Yahoo)
  @Post()
  @HttpCode(200)
  async unsubscribeViaPost(@Query('token') token: string) {
    if (!token) {
      return;
    }

    try {
      await this.unsubscribe.unsubscribeByToken(token);
    } catch {
      // RFC 8058: still return 2xx even if the token is stale/invalid
    }
  }
}
