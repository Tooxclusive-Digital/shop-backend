// src/domains/notification/email/services/credit-notification.service.ts
import { Injectable, Logger } from '@nestjs/common';
import { ResendProvider } from '../resend.provider';
import { lowCreditHtml } from '../templates/low-credit.html';

const FROM = 'SalesCenta <billing@salescenta.com>';

const TOPUP_URL = process.env.CLIENT_DASHBOARD_URL
  ? `${process.env.CLIENT_DASHBOARD_URL}/billing`
  : 'https://app.salescenta.com/billing';

@Injectable()
export class CreditNotificationService {
  private readonly logger = new Logger(CreditNotificationService.name);

  constructor(private readonly resend: ResendProvider) {}

  async sendLowCreditWarning(input: {
    email: string;
    ownerName: string;
    companyName: string;
    balance: number;
  }): Promise<void> {
    const depleted = input.balance <= 0;
    const subject = depleted
      ? `${input.companyName} is out of credits — sends and API calls are paused`
      : `${input.companyName} has ${input.balance} credit${input.balance === 1 ? '' : 's'} left`;

    try {
      await this.resend.client.emails.send({
        to: input.email,
        from: FROM,
        subject,
        html: lowCreditHtml({
          companyName: input.companyName,
          ownerName: input.ownerName,
          balance: input.balance,
          depleted,
          topUpUrl: TOPUP_URL,
        }),
      });

      this.logger.log(
        `[CreditNotification] Low-credit (${input.balance}) sent to ${input.email}`,
      );
    } catch (error: any) {
      this.logger.error(
        `[CreditNotification] Failed to send low-credit to ${input.email}`,
        error,
      );
    }
  }
}
