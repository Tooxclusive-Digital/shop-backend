import { Injectable } from '@nestjs/common';
import { AiServiceClient } from 'src/infrastructure/ai-service/ai-service.client';
import { GenerateProductContentInput } from '../input/generate-product-content.type';
import { GeneratedProductContent } from '../input/generated-product-content.type';

/**
 * Product page copy, written by shop-ai (POST /writing/product). The
 * prompt and its checks moved there unchanged on 2026-11-16; the caller
 * still checks the plan and handles the credits.
 */
@Injectable()
export class ProductContentGenerationService {
  constructor(private readonly ai: AiServiceClient) {}

  generate(dto: GenerateProductContentInput): Promise<GeneratedProductContent> {
    const { storeId: _storeId, ...body } = dto;
    return this.ai.post<GeneratedProductContent>(
      '/writing/product',
      body,
      'Failed to generate product content',
    );
  }
}
