import { Injectable } from '@nestjs/common';
import { ResendProvider } from '../resend.provider';
import {
  HealthReportTemplateData,
  healthReportHtml,
  healthReportSubject,
} from '../templates/health-report.html';
import {
  WORKER_STOPPED_SUBJECT,
  WorkerStoppedTemplateData,
  workerStoppedHtml,
} from '../templates/worker-stopped.html';
import { PLATFORM_FROM } from './email-sender.service';

/** How SalesCenta itself is doing, to the support app's owners. */
@Injectable()
export class HealthReportEmailService {
  constructor(private readonly resend: ResendProvider) {}

  /** What the morning checks found. */
  send(to: string[], data: HealthReportTemplateData) {
    return this.deliver(to, healthReportSubject(data), healthReportHtml(data));
  }

  sendWorkerStopped(to: string[], data: WorkerStoppedTemplateData) {
    return this.deliver(to, WORKER_STOPPED_SUBJECT, workerStoppedHtml(data));
  }

  // Resend answers with an error rather than throwing one. The caller needs
  // to know, so it can try again.
  private async deliver(to: string[], subject: string, html: string) {
    const { error } = await this.resend.client.emails.send({
      to,
      from: PLATFORM_FROM,
      subject,
      html,
    });
    if (error) throw new Error(`Health email not sent: ${error.message}`);
  }
}
