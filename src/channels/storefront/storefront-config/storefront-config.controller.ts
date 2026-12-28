import { Controller, Get, Query, Req, Res, UseGuards } from '@nestjs/common';
import { FastifyReply } from 'fastify';
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import { StorefrontGuard } from '../common/guard/storefront.guard';
import { CurrentStoreId } from '../common/decorators/current-store.decorator';
import { StorefrontConfigService } from 'src/domains/storefront-config/services/storefront-config.service';
import { SampleShopService } from 'src/domains/storefront-config/services/sample-shop.service';
import { StorefrontOverrideService } from 'src/domains/storefront-config/services/storefront-override.service';
import { StorefrontPreviewTokenService } from 'src/domains/storefront-config/services/storefront-preview-token.service';

@Controller('storefront-config')
export class StorefrontConfigController extends BaseController {
  constructor(
    private readonly runtime: StorefrontConfigService,
    private readonly previewTokens: StorefrontPreviewTokenService,
    private readonly overrides: StorefrontOverrideService,
    private readonly samples: SampleShopService,
  ) {
    super();
  }

  @Get('config')
  @UseGuards(StorefrontGuard)
  async getMyResolvedConfig(
    @CurrentStoreId() storeId: string,
    @Req() req: any,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Query('preview_token') previewToken?: string,
    // Sent by a storefront that puts a warning on a shop that hasn't
    // opened. Without it such a shop is refused, as it always was.
    @Query('unopened') showsUnopened?: string,
  ) {
    reply.header(
      'Cache-Control',
      'no-store, no-cache, must-revalidate, proxy-revalidate',
    );
    reply.header('Pragma', 'no-cache');
    reply.header('Expires', '0');
    reply.header('Vary', 'Host, X-Forwarded-Host, X-Store-Host');

    // A valid signed preview token lets the merchant see their unpublished
    // draft on the real storefront domain — same mechanism as Shopify's
    // theme preview links. Anyone without the token gets published, or the
    // draft of a shop that has never opened.
    const isValidPreview =
      !!previewToken && this.previewTokens.verify(previewToken, storeId);

    const draft =
      isValidPreview ||
      (showsUnopened === '1' && (await this.samples.isUnopened(storeId)));

    const config = await this.runtime.getResolvedByStoreId(storeId, {
      host: req.storefront?.host, // 👈 pass host
      overrideStatus: draft ? 'draft' : 'published',
    });
    // Taken offline: the storefront shows "We'll be back soon", except to
    // the merchant's own preview.
    if (!isValidPreview && (await this.overrides.isPaused(storeId))) {
      return { ...config, meta: { ...(config as any).meta, paused: true } };
    }
    return this.samples.withSamples(req, config as Record<string, any>);
  }
}
