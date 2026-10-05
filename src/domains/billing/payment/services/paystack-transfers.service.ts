import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { firstValueFrom } from 'rxjs';
import { getPlatformSecretKey } from './paystack-platform.config';

export type TransferResult = {
  transferCode: string | null;
  /** Paystack's transfer status: pending, success, failed, reversed, otp, … */
  status: string;
  feeMinor: number | null;
  reason: string | null;
};

/**
 * Paystack Transfers from SalesCenta's own balance (the platform key):
 * paying merchants what SalesCenta owes them for sales it made as the
 * seller. Needs Transfers enabled on the account, with OTP turned off for
 * API transfers, or every transfer stops at status "otp".
 *
 * https://paystack.com/docs/transfers/single-transfers
 */
@Injectable()
export class PaystackTransfersService {
  private readonly logger = new Logger(PaystackTransfersService.name);
  private readonly baseUrl = 'https://api.paystack.co';

  constructor(private readonly http: HttpService) {}

  private headers() {
    return {
      Authorization: `Bearer ${getPlatformSecretKey()}`,
      'Content-Type': 'application/json',
    };
  }

  private fail(action: string, error: any): never {
    const message =
      error?.response?.data?.message ?? error?.message ?? 'unknown error';
    this.logger.error(`[PaystackTransfers] ${action} failed: ${message}`);
    throw new BadRequestException(`Paystack couldn't ${action}: ${message}`);
  }

  /** A recipient for a Nigerian bank account; Paystack returns its code. */
  async createRecipient(input: {
    name: string;
    accountNumber: string;
    bankCode: string;
    currency: string;
  }): Promise<string> {
    try {
      const res = await firstValueFrom(
        this.http.post(
          `${this.baseUrl}/transferrecipient`,
          {
            type: 'nuban',
            name: input.name,
            account_number: input.accountNumber,
            bank_code: input.bankCode,
            currency: input.currency,
          },
          { headers: this.headers(), timeout: 20_000 },
        ),
      );
      const code = res.data?.data?.recipient_code;
      if (!code) throw new Error('no recipient_code in the response');
      return code;
    } catch (error) {
      this.fail('create the transfer recipient', error);
    }
  }

  /**
   * Sends `amountMinor` (kobo) from the balance. The reference is ours and
   * unique, so a retry can't pay twice: Paystack refuses a reference it has
   * seen, and the caller then looks the transfer up by it instead.
   */
  async initiateTransfer(input: {
    amountMinor: number;
    recipientCode: string;
    reference: string;
    reason: string;
  }): Promise<TransferResult> {
    try {
      const res = await firstValueFrom(
        this.http.post(
          `${this.baseUrl}/transfer`,
          {
            source: 'balance',
            amount: input.amountMinor,
            recipient: input.recipientCode,
            reference: input.reference,
            reason: input.reason,
            currency: 'NGN',
          },
          { headers: this.headers(), timeout: 30_000 },
        ),
      );
      return this.toResult(res.data?.data);
    } catch (error) {
      this.fail('send the transfer', error);
    }
  }

  /** The transfer with our reference, or null if Paystack has none. */
  async verifyTransfer(reference: string): Promise<TransferResult | null> {
    try {
      const res = await firstValueFrom(
        this.http.get(
          `${this.baseUrl}/transfer/verify/${encodeURIComponent(reference)}`,
          { headers: this.headers(), timeout: 20_000 },
        ),
      );
      return this.toResult(res.data?.data);
    } catch (error: any) {
      if (error?.response?.status === 404) return null;
      this.fail('look up the transfer', error);
    }
  }

  /** SalesCenta's Paystack balance in kobo, for the payouts summary. */
  async getNgnBalanceMinor(): Promise<number | null> {
    try {
      const res = await firstValueFrom(
        this.http.get(`${this.baseUrl}/balance`, {
          headers: this.headers(),
          timeout: 20_000,
        }),
      );
      const rows: any[] = Array.isArray(res.data?.data) ? res.data.data : [];
      const ngn = rows.find((r) => r?.currency === 'NGN');
      return typeof ngn?.balance === 'number' ? ngn.balance : null;
    } catch (error: any) {
      this.logger.warn(
        `[PaystackTransfers] balance lookup failed: ${error?.response?.data?.message ?? error?.message}`,
      );
      return null;
    }
  }

  private toResult(data: any): TransferResult {
    return {
      transferCode: data?.transfer_code ?? null,
      status: String(data?.status ?? 'pending'),
      feeMinor:
        typeof data?.fee_charged === 'number'
          ? data.fee_charged
          : typeof data?.fees === 'number'
            ? data.fees
            : null,
      reason: data?.gateway_response ?? data?.reason ?? null,
    };
  }
}
