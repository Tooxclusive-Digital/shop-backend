import { Controller, Get, Query, Res } from '@nestjs/common';
import { FastifyReply } from 'fastify';
import { MarketingOptInService } from 'src/domains/customers/marketing-opt-in.service';

function optInPage(message: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Confirm subscription</title>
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
@Controller('marketing-opt-in')
export class MarketingOptInController {
  constructor(private readonly optIn: MarketingOptInService) {}

  @Get('confirm')
  async confirm(
    @Query('token') token: string,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    if (!token) {
      reply.header('Content-Type', 'text/html; charset=utf-8');
      return optInPage('Missing or invalid confirmation link.');
    }

    try {
      const { redirectUrl } = await this.optIn.confirmByToken(token);
      if (redirectUrl) {
        reply.redirect(redirectUrl, 302);
        return;
      }
      reply.header('Content-Type', 'text/html; charset=utf-8');
      return optInPage(
        'Thanks for confirming — you will now receive emails from us.',
      );
    } catch {
      reply.header('Content-Type', 'text/html; charset=utf-8');
      return optInPage('This confirmation link is invalid or has expired.');
    }
  }
}
