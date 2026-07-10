import { Module } from '@nestjs/common';
import { SeoGenerationService } from './services/seo-generation.service';

@Module({
  providers: [SeoGenerationService],
  exports: [SeoGenerationService],
})
export class SeoGenerationModule {}
