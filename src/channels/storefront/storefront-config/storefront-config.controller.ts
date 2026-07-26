import { Controller, Get, Query, Req, Res, UseGuards } from '@nestjs/common';
import { FastifyReply } from 'fastify';
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import { StorefrontGuard } from '../common/guard/storefront.guard';
import { CurrentStoreId } from '../common/decorators/current-store.decorator';
import { StorefrontConfigService } from 'src/domains/storefront-config/services/storefront-config.service';
import { StorefrontPreviewTokenService } from 'src/domains/storefront-config/services/storefront-preview-token.service';

@Controller('storefront-config')
export class StorefrontConfigController extends BaseController {
  constructor(
    private readonly runtime: StorefrontConfigService,
    private readonly previewTokens: StorefrontPreviewTokenService,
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
    // theme preview links. Anyone without the token still gets published.
    const isValidPreview =
      !!previewToken && this.previewTokens.verify(previewToken, storeId);

    return this.runtime.getResolvedByStoreId(storeId, {
      host: req.storefront?.host, // 👈 pass host
      overrideStatus: isValidPreview ? 'draft' : 'published',
    });
  }
}
