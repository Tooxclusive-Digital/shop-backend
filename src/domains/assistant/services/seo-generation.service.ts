import { Injectable } from '@nestjs/common';
import { AiServiceClient } from 'src/infrastructure/ai-service/ai-service.client';
import { GenerateSeoInput } from '../input/generate-seo.type';

/**
 * An SEO title and description for a product, collection or blog post,
 * written by shop-ai (POST /writing/seo). The prompt and its "name/title
 * is required" checks moved there unchanged on 2026-11-16; the caller
 * still checks the plan and handles the credits.
 */
@Injectable()
export class SeoGenerationService {
  constructor(private readonly ai: AiServiceClient) {}

  generate(
    dto: GenerateSeoInput,
  ): Promise<{ seoTitle: string; seoDescription: string }> {
    const { storeId: _storeId, ...body } = dto;
    return this.ai.post<{ seoTitle: string; seoDescription: string }>(
      '/writing/seo',
      body,
      'Failed to generate SEO copy',
    );
  }
}
