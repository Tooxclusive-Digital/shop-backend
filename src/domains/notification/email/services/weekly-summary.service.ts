import { Injectable } from '@nestjs/common';
import { ResendProvider } from '../resend.provider';
import {
  WeeklySummaryTemplateData,
  weeklySummaryHtml,
  weeklySummarySubject,
} from '../templates/weekly-summary.html';
import { PLATFORM_FROM } from './email-sender.service';

/** The week's sales, to a store's owners and managers. */
@Injectable()
export class WeeklySummaryEmailService {
  constructor(private readonly resend: ResendProvider) {}

  async send(to: string, data: WeeklySummaryTemplateData): Promise<void> {
    const res = await this.resend.client.emails.send({
      to,
      from: PLATFORM_FROM,
      subject: weeklySummarySubject(data),
      html: weeklySummaryHtml(data),
    });
    if (res?.error) throw new Error(res.error.message ?? 'Resend error');
  }
}
