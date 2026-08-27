import { Controller, Get, Param, Query } from '@nestjs/common';
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import { PlatformContentService } from 'src/domains/platform/services/platform-content.service';
import { platformPostCategoryEnum } from 'src/infrastructure/drizzle/schema';

type PlatformPostCategory =
  (typeof platformPostCategoryEnum.enumValues)[number];

/**
 * Public, unauthenticated — consumed by the mobile app's Tips & Updates
 * feed and landing-app's public blog pages. No write endpoints here;
 * posts are authored through the guarded `platform` channel.
 */
@Controller('content/platform-posts')
export class PlatformContentController extends BaseController {
  constructor(private readonly platformContent: PlatformContentService) {
    super();
  }

  @Get()
  list(
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Query('category') category?: PlatformPostCategory,
  ) {
    return this.platformContent.list({
      page: page ? Number(page) : undefined,
      limit: limit ? Number(limit) : undefined,
      category,
    });
  }

  @Get(':slug')
  getBySlug(@Param('slug') slug: string) {
    return this.platformContent.getBySlug(slug);
  }
}
