import { Injectable } from '@nestjs/common';
import { ResendProvider } from '../resend.provider';
import {
  FollowUpsDigestTemplateData,
  followUpsDigestHtml,
  followUpsDigestSubject,
} from '../templates/follow-ups-digest.html';
import { PLATFORM_FROM } from './email-sender.service';

export type SendFollowUpsDigestInput = Omit<
  FollowUpsDigestTemplateData,
  'followUpsUrl' | 'settingsUrl'
> & { toEmail: string };

/** The 8:00 follow-ups email, to one person. */
@Injectable()
export class FollowUpsDigestEmailService {
  constructor(private readonly resend: ResendProvider) {}

  /** A deal's page, for the rows to link to. */
  dealUrl(dealId: string) {
    const base = process.env.CLIENT_DASHBOARD_URL;
    return base ? `${base}/sales/pipeline/${dealId}` : undefined;
  }

  async send({ toEmail, ...data }: SendFollowUpsDigestInput) {
    const base = process.env.CLIENT_DASHBOARD_URL;
    const full: FollowUpsDigestTemplateData = {
      ...data,
      followUpsUrl: base ? `${base}/sales/follow-ups` : undefined,
      settingsUrl: base ? `${base}/profile` : undefined,
    };
    await this.resend.client.emails.send({
      to: toEmail,
      from: PLATFORM_FROM,
      subject: followUpsDigestSubject(full),
      html: followUpsDigestHtml(full),
    });
  }
}
