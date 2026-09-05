import {
  Body,
  Controller,
  Get,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import { FastifyReply } from 'fastify';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { SupportAccessService } from 'src/domains/support-access/services/support-access.service';
import { RedeemHandoffDto } from './dto/support-access.dto';

/**
 * The merchant's side of a support access request, reached straight from
 * a link in their email.
 *
 * Served as HTML by the backend rather than routed into a frontend, the
 * same way unsubscribe works (see campaigns/unsubscribe.controller.ts).
 * The merchant may not be signed in — and requiring a login before they
 * can *decline* would be backwards — so there is nothing for a frontend
 * to add here. One less deploy target that has to be up for consent to
 * work.
 *
 * Throttled because these are reachable by anyone with a URL: without it
 * a token could be brute-forced given enough attempts.
 */
@Controller('support-access')
@UseGuards(ThrottlerGuard)
export class PublicSupportAccessController {
  constructor(private readonly supportAccess: SupportAccessService) {}

  /**
   * Redeem a handoff code for an impersonation session.
   *
   * Called server-side by admin, never from a browser: the response
   * carries a live token, and the point of the code is that the token
   * never reaches a client. Throttled hard — a code is 24 random bytes
   * with a 60-second life, and this is the only way to spend one.
   */
  @Post('redeem')
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  async redeem(@Body() dto: RedeemHandoffDto) {
    return this.supportAccess.redeemHandoffCode(dto.code);
  }

  @Get()
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  async decide(
    @Query('token') token: string,
    @Query('decision') decision: string,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    reply.header('Content-Type', 'text/html; charset=utf-8');

    if (!token) {
      return page('Missing or invalid link.');
    }

    try {
      if (decision === 'approve') {
        const result = await this.supportAccess.approve(token);
        const until = result.expiresAt
          ? new Date(result.expiresAt).toLocaleString('en-GB', {
              day: 'numeric',
              month: 'short',
              hour: '2-digit',
              minute: '2-digit',
            })
          : null;

        return page('Access approved', [
          'Our team can work in your store' +
            (until ? ` until ${until}` : ' for the next 24 hours') +
            '.',
          "You'll see a banner in your dashboard while they're in, and you can end it at any time from there.",
        ]);
      }

      if (decision === 'deny') {
        await this.supportAccess.deny(token);
        return page('Request declined', [
          'Nobody has been given access to your store.',
        ]);
      }

      // No decision in the URL — show what is being asked, with the two
      // choices as links back to this same endpoint.
      const details = await this.supportAccess.describeForConsent(token);

      if (details.status !== 'pending') {
        return page('Support access', [
          details.status === 'expired'
            ? 'This request has expired. Ask us to send a new one.'
            : 'This request has already been answered.',
        ]);
      }

      return decisionPage(token, details.reason);
    } catch (err: any) {
      return page('Support access', [
        err?.response?.message ??
          err?.message ??
          'This link is not valid or has expired.',
      ]);
    }
  }
}

const SHELL = (title: string, inner: string) => `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>${title}</title>
  <meta name="viewport" content="width=device-width, initial-scale=1" />
</head>
<body style="margin:0;padding:0;background:#f4f4f4;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;">
  <div style="max-width:520px;margin:64px auto;background:#ffffff;padding:32px;border-radius:12px;">
    ${inner}
  </div>
</body>
</html>`;

function page(heading: string, paragraphs: string[] = []) {
  return SHELL(
    heading,
    `<h1 style="font-size:20px;color:#0f172a;margin:0 0 12px 0;">${heading}</h1>` +
      paragraphs
        .map(
          (p) =>
            `<p style="font-size:15px;line-height:1.6;color:#475569;margin:0 0 10px 0;">${p}</p>`,
        )
        .join(''),
  );
}

/**
 * The decision itself is a separate click, not something the emailed link
 * performs on load: a link preview, scanner or prefetch that touches the
 * URL must not be able to grant access without a person seeing anything.
 */
function decisionPage(token: string, reason: string) {
  const base = `/api/support-access?token=${encodeURIComponent(token)}`;
  return SHELL(
    'Support access request',
    `
    <h1 style="font-size:20px;color:#0f172a;margin:0 0 12px 0;">Can our team work in your store?</h1>
    <p style="font-size:15px;line-height:1.6;color:#475569;margin:0 0 16px 0;">
      Someone from SalesCenta support is asking for access. Here's what they said they'd do:
    </p>
    <p style="font-size:15px;line-height:1.6;color:#0f172a;background:#f8fafc;border-left:3px solid #00626F;padding:14px 16px;border-radius:4px;margin:0 0 20px 0;">
      ${escapeHtml(reason)}
    </p>
    <ul style="font-size:14px;line-height:1.7;color:#475569;margin:0 0 24px 0;padding-left:20px;">
      <li>They'll have access for 24 hours.</li>
      <li>Everything they change is recorded.</li>
      <li>You can end it at any time from your dashboard.</li>
    </ul>
    <a href="${base}&decision=approve" style="display:inline-block;padding:12px 24px;background:#00626F;color:#ffffff;font-size:15px;font-weight:600;text-decoration:none;border-radius:8px;margin-right:10px;">Yes, allow access</a>
    <a href="${base}&decision=deny" style="display:inline-block;padding:12px 22px;background:#ffffff;color:#475569;font-size:15px;font-weight:600;text-decoration:none;border:1px solid #cbd5e1;border-radius:8px;">No thanks</a>
  `,
  );
}

/** The reason is operator-supplied text rendered into HTML. */
function escapeHtml(value: string) {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
