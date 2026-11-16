import { Injectable } from '@nestjs/common';
import { AiServiceClient } from 'src/infrastructure/ai-service/ai-service.client';
import { GenerateCategoryContentInput } from '../input/generate-category-content.type';
import { GeneratedCategoryContent } from '../input/generated-category-content.type';

/**
 * A collection's description and long "about" section, written by shop-ai
 * (POST /writing/category). The prompt moved there unchanged on
 * 2026-11-16; the caller still checks the plan and handles the credits.
 */
@Injectable()
export class CategoryContentGenerationService {
  constructor(private readonly ai: AiServiceClient) {}

  generate(
    dto: GenerateCategoryContentInput,
  ): Promise<GeneratedCategoryContent> {
    const { storeId: _storeId, ...body } = dto;
    return this.ai.post<GeneratedCategoryContent>(
      '/writing/category',
      body,
      'Failed to generate collection content',
    );
  }
}
