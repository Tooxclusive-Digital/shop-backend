import { Injectable } from '@nestjs/common';
import { ResendProvider } from '../resend.provider';
import {
  HealthReportTemplateData,
  healthReportHtml,
  healthReportSubject,
} from '../templates/health-report.html';
import { PLATFORM_FROM } from './email-sender.service';

/** What the morning health checks found, to the support app's owners. */
@Injectable()
export class HealthReportEmailService {
  constructor(private readonly resend: ResendProvider) {}

  async send(to: string[], data: HealthReportTemplateData) {
    // Resend answers with an error rather than throwing one. The caller
    // needs to know, so it tries again tomorrow.
    const { error } = await this.resend.client.emails.send({
      to,
      from: PLATFORM_FROM,
      subject: healthReportSubject(data),
      html: healthReportHtml(data),
    });
    if (error) throw new Error(`Health email not sent: ${error.message}`);
  }
}
