import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, desc, eq, isNotNull } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  campaigns,
  emailSenderConfig,
  stores,
} from 'src/infrastructure/drizzle/schema';
import { StorefrontConfigService } from 'src/domains/storefront-config/services/storefront-config.service';
import {
  defaultSettings,
  readCampaignContent,
} from 'src/domains/campaigns/content/campaign-content';
import { EmailBrand, storeBrand } from '../layout';
import { storeReplyTo } from '../store-reply-to';
import {
  plainNewsletterLook,
  type NewsletterLook,
} from '../templates/abandoned-cart.html';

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

  /**
   * How the store's newsletters look, for mail sent like one (the cart
   * reminder): the header and footer from its email settings, and the
   * fonts and colours of the last campaign it sent. A store that has
   * never sent one gets the builder's defaults in its brand colour.
   */
  async newsletterFor(
    storeId: string | null | undefined,
    fallbackName?: string | null,
  ): Promise<NewsletterLook> {
    const name = fallbackName?.trim() || 'Your store';
    if (!storeId) return plainNewsletterLook(name);

    try {
      const [[config], [store], [latest], resolved] = await Promise.all([
        this.db
          .select({
            fromName: emailSenderConfig.fromName,
            logoUrl: emailSenderConfig.logoUrl,
            brandColor: emailSenderConfig.brandColor,
            companyAddress: emailSenderConfig.companyAddress,
            footerTagline: emailSenderConfig.footerTagline,
            socialLinks: emailSenderConfig.socialLinks,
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
        this.db
          .select({ contentJson: campaigns.contentJson })
          .from(campaigns)
          .where(
            and(eq(campaigns.storeId, storeId), isNotNull(campaigns.sentAt)),
          )
          .orderBy(desc(campaigns.sentAt))
          .limit(1)
          .execute(),
        this.storefrontConfig
          .getResolvedByStoreId(storeId)
          .catch(() => null) as Promise<any>,
      ]);

      let socialLinks: NewsletterLook['sender']['socialLinks'] = {};
      try {
        if (config?.socialLinks) socialLinks = JSON.parse(config.socialLinks);
      } catch {
        socialLinks = {};
      }

      const theme = resolved?.theme ?? {};
      const brandColor = config?.brandColor ?? null;
      const settings = latest?.contentJson
        ? readCampaignContent(latest.contentJson, brandColor).settings
        : defaultSettings(brandColor);

      return {
        sender: {
          fromName: config?.fromName || store?.name || name,
          logoUrl: config?.logoUrl || theme?.assets?.logoUrl || null,
          brandColor,
          companyAddress: config?.companyAddress ?? null,
          footerTagline: config?.footerTagline ?? null,
          socialLinks,
        },
        settings,
        storeFonts:
          settings.font === 'store'
            ? {
                sans: theme?.fonts?.sans ?? null,
                heading: theme?.fonts?.heading ?? null,
              }
            : null,
      };
    } catch (err: any) {
      // Like branding, never worth failing a send over.
      this.logger.warn(
        `Newsletter look lookup failed for store=${storeId}: ${err?.message}`,
      );
      return plainNewsletterLook(name);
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
