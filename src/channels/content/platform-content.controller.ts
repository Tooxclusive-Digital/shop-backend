import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { HelpArticleFeedbackDto } from 'src/channels/platform/dto/platform-post.dto';
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import { PlatformContentService } from 'src/domains/platform/services/platform-content.service';
import { platformPostCategoryEnum } from 'src/infrastructure/drizzle/schema';

type PlatformPostCategory =
  (typeof platformPostCategoryEnum.enumValues)[number];

/**
 * Public, unauthenticated — consumed by the mobile app's Tips & Updates
 * feed, landing-app's public blog pages and the support site's help centre.
 * Posts are authored through the guarded `platform` channel; the only write
 * here is a reader's throttled "Was this helpful?" answer.
 */
@Controller('content/platform-posts')
export class PlatformContentController extends BaseController {
  constructor(private readonly platformContent: PlatformContentService) {
    super();
  }

  /**
   * Defaults to the in-product categories (feature updates and testimonials)
   * so the app and admin carousels get merchant-facing news only. Callers that
   * want how-tos — landing's /learn — pass `category` explicitly.
   */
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

  /**
   * Help-centre index. Declared before `:slug` — Nest matches routes in
   * declaration order, so a later `help` would be swallowed by the wildcard
   * and read as a post slug.
   */
  @Get('help')
  helpIndex() {
    return this.platformContent.helpIndex();
  }

  /**
   * The help index with each article's text, for the support site's own
   * search. Declared before `:slug` for the same reason as `help`.
   */
  @Get('help/search-index')
  helpSearchIndex() {
    return this.platformContent.helpSearchIndex();
  }

  /** "Was this helpful?" on a help article. Anonymous, so throttled per IP. */
  @Post(':id/feedback')
  @HttpCode(200)
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 20, ttl: 600_000 } })
  helpFeedback(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: HelpArticleFeedbackDto,
  ) {
    return this.platformContent.recordHelpFeedback(id, dto.helpful);
  }

  @Get(':slug')
  getBySlug(@Param('slug') slug: string) {
    return this.platformContent.getBySlug(slug);
  }
}
