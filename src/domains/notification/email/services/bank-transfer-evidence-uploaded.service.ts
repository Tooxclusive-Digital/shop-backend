import { Injectable } from '@nestjs/common';
import { ResendProvider } from '../resend.provider';
import { bankTransferEvidenceUploadedHtml } from '../templates/bank-transfer-evidence-uploaded.html';
import { SendBankTransferEvidenceUploadedEmailInput } from '../../input/bank-transfer-evidence-uploaded.type';
import { PLATFORM_FROM } from './email-sender.service';

@Injectable()
export class BankTransferEvidenceUploadedNotificationService {
  constructor(private readonly resend: ResendProvider) {}

  async sendEvidenceUploadedEmail(
    input: SendBankTransferEvidenceUploadedEmailInput,
  ) {
    try {
      const orderUrl = process.env.CLIENT_DASHBOARD_URL
        ? `${process.env.CLIENT_DASHBOARD_URL}/sales/orders/${input.orderId}`
        : undefined;

      await this.resend.client.emails.send({
        to: input.toEmail,
        from: PLATFORM_FROM,
        subject: `Action Needed — Bank Transfer Proof for Order ${input.orderNumber}`,
        html: bankTransferEvidenceUploadedHtml({
          orderNumber: input.orderNumber,
          amount: input.amount ?? 0,
          currency: input.currency,
          fileName: input.fileName,
          storeName: input.storeName,
          orderUrl,
        }),
      });
    } catch (error: any) {
      console.error(
        'Failed to send bank transfer evidence uploaded email:',
        error,
      );
      throw error;
    }
  }
}
