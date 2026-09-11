import { Body, Controller, Post, UseGuards } from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { PlanGuard } from '../common/guards/plan.guard';
import { RequirePlanFeature } from '../common/decorator/require-plan-feature.decorator';
import { CurrentUser } from '../common/decorator/current-user.decorator';
import { User } from 'src/domains/iam/types/user.type';
import { SeoGenerationService } from 'src/domains/assistant/services/seo-generation.service';
import { AI_GENERATION_CREDIT_COST } from 'src/domains/assistant/ai-credit-cost';
import { CreditService } from 'src/domains/subscriptions/credits/credits.service';
import { GenerateSeoDto } from './dto/generate-seo.dto';

@Controller('admin/seo')
@UseGuards(JwtAuthGuard, PlanGuard)
@RequirePlanFeature('seoGeneration')
export class SeoController extends BaseController {
  constructor(
    private readonly seoGeneration: SeoGenerationService,
    private readonly credits: CreditService,
  ) {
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
  async generate(@CurrentUser() user: User, @Body() dto: GenerateSeoDto) {
    // Debit before the call, refund if it fails — same pattern as
    // campaign sends (see CampaignSendService), so a merchant is never
    // charged for a generation that didn't actually happen. referenceId
    // is a uuid column and there's no real entity id at this point (SEO
    // suggestions are generated before anything is saved), so it's left
    // null rather than passing dto.entityType — referenceType already
    // records which flow this transaction is for.
    await this.credits.debit(
      user.companyId,
      AI_GENERATION_CREDIT_COST,
      'ai',
      'seo_generation',
      null,
    );

    try {
      return await this.seoGeneration.generate(dto);
    } catch (err) {
      await this.credits.refund(
        user.companyId,
        AI_GENERATION_CREDIT_COST,
        'ai',
        'seo_generation',
        null,
        `Generation failed: ${(err as Error).message}`,
      );
      throw err;
    }
  }
}
