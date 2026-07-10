import { Body, Controller, Post, UseGuards } from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { PlanGuard } from '../common/guards/plan.guard';
import { RequirePlanFeature } from '../common/decorator/require-plan-feature.decorator';
import { SeoGenerationService } from 'src/domains/seo-generation/services/seo-generation.service';
import { GenerateSeoDto } from 'src/domains/seo-generation/dto/generate-seo.dto';

@Controller('admin/seo')
@UseGuards(JwtAuthGuard, PlanGuard)
@RequirePlanFeature('seoGeneration')
export class SeoController extends BaseController {
  constructor(private readonly seoGeneration: SeoGenerationService) {
    super();
  }

  @Post('generate')
  // No permission gate beyond auth — this is read-only (returns suggested
  // copy, doesn't persist anything), and is shared across products,
  // categories, and blog posts, which don't share a single write
  // permission key. The plan guard + throttle above are the real gates.
  // ThrottlerGuard must be applied explicitly — ThrottlerModule.forRoot in
  // app.module.ts only registers limits, it isn't bound as a global
  // APP_GUARD, so @Throttle alone is a no-op without this (see the same
  // note on AssistantController).
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  generate(@Body() dto: GenerateSeoDto) {
    return this.seoGeneration.generate(dto);
  }
}
