import { Injectable, Logger } from '@nestjs/common';
import { ProductsService } from 'src/domains/catalog/services/products.service';
import { BundleAvailabilityService } from 'src/domains/catalog/services/bundle-availability.service';
import { mapProductToDetailResponse } from 'src/domains/catalog/mappers/product.mapper';
import { StoresService } from 'src/domains/commerce/stores/stores.service';
import { StorefrontConfigService } from 'src/domains/storefront-config/services/storefront-config.service';
import { EmailSenderConfigService } from './email-sender-config.service';
import {
  productIdsIn,
  readCampaignContent,
  type CampaignContent,
} from '../content/campaign-content';
import { hostOfDomain } from '../render/campaign-links';
import {
  renderCampaignEmail,
  type ProductCard,
  type SenderBranding,
} from '../render/render-campaign-email';
import type { StoreFonts } from '../render/campaign-fonts';

type RenderInput = {
  companyId: string;
  storeId: string;
  /** Null for the builder's preview: links are not tagged. */
  campaignId: string | null;
  contentJson: string | null;
  subject?: string | null;
  previewText?: string | null;
};

/**
 * Everything a campaign email needs besides its blocks: the store's
 * branding from email settings, its domains (to tag links) and the
 * products its product blocks show, read now so a send uses today's
 * price and photo.
 */
@Injectable()
export class CampaignRenderService {
  private readonly logger = new Logger(CampaignRenderService.name);

  constructor(
    private readonly emailConfig: EmailSenderConfigService,
    private readonly stores: StoresService,
    private readonly products: ProductsService,
    private readonly bundles: BundleAvailabilityService,
    private readonly storefrontConfig: StorefrontConfigService,
  ) {}

  /**
   * @param requireSender sends need saved email settings; the builder's
   * preview falls back to the store's name so it works before they exist.
   */
  async render(input: RenderInput, requireSender = true) {
    const sender = await this.sender(
      input.companyId,
      input.storeId,
      requireSender,
    );
    const content = readCampaignContent(input.contentJson, sender.brandColor);

    const [storeUrl, storeHosts] = await this.storeAddress(
      input.companyId,
      input.storeId,
    );
    const products = await this.loadProducts(
      input.companyId,
      input.storeId,
      storeUrl,
      productIdsIn(content),
    );

    const storeFonts =
      content.settings.font === 'store'
        ? await this.storeFonts(input.storeId)
        : null;

    const { html, warnings } = await renderCampaignEmail(content, {
      subject: input.subject,
      previewText: input.previewText,
      sender,
      products,
      links: { storeHosts, campaignId: input.campaignId },
      storeFonts,
    });
    if (warnings.length) {
      this.logger.warn(
        `Campaign ${input.campaignId ?? 'preview'} rendered with: ${warnings.join('; ')}`,
      );
    }

    return { html, content, missingProducts: this.missing(content, products) };
  }

  private missing(
    content: CampaignContent,
    products: Map<string, ProductCard>,
  ) {
    return productIdsIn(content).filter((id) => !products.has(id));
  }

  private async sender(
    companyId: string,
    storeId: string,
    required: boolean,
  ): Promise<SenderBranding> {
    const config = required
      ? await this.emailConfig.getConfigOrThrow(companyId, storeId)
      : await this.emailConfig.getConfig(companyId, storeId);

    let socialLinks: SenderBranding['socialLinks'] = {};
    try {
      if (config?.socialLinks) socialLinks = JSON.parse(config.socialLinks);
    } catch {
      socialLinks = {};
    }

    let fromName = config?.fromName ?? '';
    if (!fromName) {
      const store = await this.stores
        .getStoreById(companyId, storeId)
        .catch(() => null);
      fromName = (store as any)?.name ?? 'Your store';
    }

    return {
      fromName,
      logoUrl: config?.logoUrl ?? null,
      brandColor: config?.brandColor ?? null,
      companyAddress: config?.companyAddress ?? null,
      footerTagline: config?.footerTagline ?? null,
      socialLinks,
    };
  }

  /**
   * The fonts on the live storefront. Without them the email uses its
   * everyday fonts; never worth failing a send over.
   */
  private async storeFonts(storeId: string): Promise<StoreFonts | null> {
    try {
      const resolved: any =
        await this.storefrontConfig.getResolvedByStoreId(storeId);
      const fonts = resolved?.theme?.fonts ?? {};
      return { sans: fonts.sans ?? null, heading: fonts.heading ?? null };
    } catch (err) {
      this.logger.warn(
        `Store fonts for ${storeId} could not be read: ${(err as Error).message}`,
      );
      return null;
    }
  }

  /** The website's address, and every domain the store answers on. */
  private async storeAddress(
    companyId: string,
    storeId: string,
  ): Promise<[string | null, Set<string>]> {
    const domains = await this.stores
      .getStoreDomains(companyId, storeId)
      .catch(() => [] as any[]);
    const hosts = new Set<string>();
    for (const d of domains as Array<{ domain: string }>) {
      const host = hostOfDomain(d.domain ?? '');
      if (host) hosts.add(host);
    }
    const { url } = await this.stores
      .getPrimaryStoreUrl(companyId, storeId)
      .catch(() => ({ url: null }));
    return [url ? url.replace(/\/+$/, '') : null, hosts];
  }

  /**
   * Products as the storefront shows them: name, first photo, price
   * (bundles priced as on their listing) and page. One that is gone,
   * hidden or another store's is left out, and the block skips it.
   */
  private async loadProducts(
    companyId: string,
    storeId: string,
    storeUrl: string | null,
    ids: string[],
  ): Promise<Map<string, ProductCard>> {
    const cards = new Map<string, ProductCard>();
    if (!ids.length || !storeUrl) return cards;

    const currency = await this.products.getStoreCurrency(storeId);

    for (const id of ids) {
      try {
        const product: any = await this.products.getProductWithRelations(
          companyId,
          id,
        );
        if (
          product.storeId !== storeId ||
          product.status !== 'active' ||
          product.deletedAt
        ) {
          continue;
        }
        const [detail]: any[] = await this.bundles.withBundleListingPrices(
          companyId,
          [mapProductToDetailResponse(product, currency)],
          currency,
        );
        cards.set(id, {
          id,
          name: detail.name,
          url: `${storeUrl}/products/${detail.slug}`,
          image: detail.images?.[0]?.src || null,
          price: String(detail.price_html ?? '')
            .replace(/<[^>]*>/g, '')
            .replace(/&nbsp;/g, ' ')
            .trim(),
        });
      } catch (err) {
        this.logger.warn(
          `Campaign product ${id} could not be loaded: ${(err as Error).message}`,
        );
      }
    }

    return cards;
  }
}
