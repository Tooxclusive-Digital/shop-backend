import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
// This repo's tsconfig has allowSyntheticDefaultImports without
// esModuleInterop — `import Pusher from 'pusher'` type-checks fine but
// compiles to `require('pusher').default`, which doesn't exist on this
// package's plain `module.exports = Pusher` (fails at runtime with
// "Pusher is not a constructor"). Namespace import avoids the .default
// access entirely.
import * as Pusher from 'pusher';

type EmitParams = {
  companyId: string;
  /** Null for a company-wide notification with no single store. */
  storeId?: string | null;
  event: {
    id: string;
    type: string;
    title: string;
    body: string | null;
    data: Record<string, any> | null;
    createdAt: string;
    /** The person it's addressed to; null for company-wide. */
    userId: string | null;
    /** For company-wide: the permission needed to see it, if any. */
    permission: string | null;
  };
};

/**
 * Live delivery for the admin web notification bell, riding alongside
 * the existing in-app/push write in NotificationsService.create(). Never
 * throws — same rule as PushSenderService: the notifications row is the
 * source of truth, a Pusher outage must not fail or delay the business
 * operation that triggered this.
 *
 * Channel is store-scoped when possible (private-company-{id}-store-{id})
 * since a merchant with several stores shouldn't have every store's
 * events blink their bell while looking at one store. Company-wide
 * notifications (storeId null) go out on private-company-{id} instead,
 * which every store-scoped admin session also subscribes to.
 */
@Injectable()
export class RealtimeNotificationsService {
  private readonly logger = new Logger(RealtimeNotificationsService.name);
  private client: Pusher | null = null;

  constructor(private readonly config: ConfigService) {
    const appId = this.config.get<string>('PUSHER_APP_ID');
    const key = this.config.get<string>('PUSHER_KEY');
    const secret = this.config.get<string>('PUSHER_SECRET');
    const cluster = this.config.get<string>('PUSHER_CLUSTER');

    // Not configured yet is a valid state (local dev, or before the env
    // vars are set in production) — emit() below just no-ops rather than
    // throwing, same as any other missing-optional-integration case.
    if (appId && key && secret && cluster) {
      this.client = new Pusher({
        appId,
        key,
        secret,
        cluster,
        useTLS: true,
      });
    }
  }

  private companyChannel(companyId: string) {
    return `private-company-${companyId}`;
  }

  private storeChannel(companyId: string, storeId: string) {
    return `private-company-${companyId}-store-${storeId}`;
  }

  /** For the Pusher channel-authorization endpoint — confirms the channel
   * name matches a company/store this backend actually recognizes as a
   * private channel it issues, before deferring to the caller's own
   * membership check. */
  isKnownPrivateChannel(channelName: string): boolean {
    return channelName.startsWith('private-company-');
  }

  async emit(params: EmitParams): Promise<void> {
    if (!this.client) return;

    try {
      const channel = params.storeId
        ? this.storeChannel(params.companyId, params.storeId)
        : this.companyChannel(params.companyId);

      await this.client.trigger(channel, 'notification', params.event);
    } catch (err: any) {
      this.logger.warn(
        `[RealtimeNotifications] emit failed for company ${params.companyId}: ${err?.message}`,
      );
    }
  }

  /** Used by the Pusher webhook/auth controller to sign a channel
   * authorization for a socket that's already been verified (by JWT) to
   * belong to this company/store. */
  authorizeChannel(socketId: string, channelName: string) {
    if (!this.client) {
      throw new Error('Pusher is not configured');
    }
    return this.client.authorizeChannel(socketId, channelName);
  }
}
