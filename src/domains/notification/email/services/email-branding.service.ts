import { Inject, Injectable, Logger } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { emailSenderConfig, stores } from 'src/infrastructure/drizzle/schema';
import { StorefrontConfigService } from 'src/domains/storefront-config/services/storefront-config.service';
import { EmailBrand, storeBrand } from '../layout';
import { storeReplyTo } from '../store-reply-to';

/**
 * How a store looks at the top and bottom of the mail it sends its
 * customers: its logo, its brand colour and its address.
 *
 * The store's email settings (Marketing → Email configuration) win, since
 * they were set for email. Anything left blank there falls back to the
 * storefront's Appearance settings, then to just the store's name.
 */
@Injectable()
export class EmailBrandingService {
  private readonly logger = new Logger(EmailBrandingService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly storefrontConfig: StorefrontConfigService,
  ) {}

  async forStore(
    storeId: string | null | undefined,
    fallbackName?: string | null,
  ): Promise<EmailBrand> {
    if (!storeId) return storeBrand(fallbackName);

    try {
      const [[sender], [store], resolved] = await Promise.all([
        this.db
          .select({
            logoUrl: emailSenderConfig.logoUrl,
            brandColor: emailSenderConfig.brandColor,
            companyAddress: emailSenderConfig.companyAddress,
          })
          .from(emailSenderConfig)
          .where(eq(emailSenderConfig.storeId, storeId))
          .limit(1)
          .execute(),
        this.db
          .select({ name: stores.name })
          .from(stores)
          .where(eq(stores.id, storeId))
          .limit(1)
          .execute(),
        this.storefrontConfig
          .getResolvedByStoreId(storeId)
          .catch(() => null) as Promise<any>,
      ]);

      const theme = resolved?.theme ?? {};
      return storeBrand(fallbackName || store?.name, {
        logoUrl: sender?.logoUrl || theme?.assets?.logoUrl || null,
        accent: sender?.brandColor || theme?.colors?.light?.primary || null,
        address: sender?.companyAddress || null,
      });
    } catch (err: any) {
      // Branding is never worth failing a send over.
      this.logger.warn(
        `Email branding lookup failed for store=${storeId}: ${err?.message}`,
      );
      return storeBrand(fallbackName);
    }
  }

  /** Reply-To for the store's mail to its customers (see storeReplyTo). */
  async replyToFor(
    storeId: string | null | undefined,
  ): Promise<string | undefined> {
    try {
      return await storeReplyTo(this.db, storeId);
    } catch (err: any) {
      // Like branding, never worth failing a send over.
      this.logger.warn(
        `Reply-To lookup failed for store=${storeId}: ${err?.message}`,
      );
      return undefined;
    }
  }
}
