import { Inject, Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { deviceTokens } from 'src/infrastructure/drizzle/schema';

@Injectable()
export class DeviceTokensService {
  constructor(@Inject(DRIZZLE) private readonly db: db) {}

  /**
   * Register (or re-point) a device's push token. Tokens are unique per
   * device, so a conflict means this device was previously registered —
   * possibly by a different user on a shared device. Reassigning the row
   * rather than inserting a second one is what stops the previous user
   * from continuing to receive that device's pushes after sign-out.
   */
  async register(params: {
    userId: string;
    companyId: string;
    token: string;
    platform: string;
  }) {
    await this.db
      .insert(deviceTokens)
      .values({
        userId: params.userId,
        companyId: params.companyId,
        token: params.token,
        platform: params.platform,
      })
      .onConflictDoUpdate({
        target: deviceTokens.token,
        set: {
          userId: params.userId,
          companyId: params.companyId,
          platform: params.platform,
          lastUsedAt: new Date(),
        },
      })
      .execute();

    return { success: true };
  }

  /** Called on sign-out so a logged-out device stops receiving pushes. */
  async unregister(token: string) {
    await this.db
      .delete(deviceTokens)
      .where(eq(deviceTokens.token, token))
      .execute();

    return { success: true };
  }
}
