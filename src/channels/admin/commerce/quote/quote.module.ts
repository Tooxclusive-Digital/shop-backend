import { Module } from '@nestjs/common';
import { PipelineModule } from 'src/domains/pipeline/pipeline.module';
import { QuoteController } from './quote.controller';

@Module({
  // A new quote goes on a deal (DealQuotesService.connectNewQuote).
  imports: [PipelineModule],
  controllers: [QuoteController],
})
export class AdminQuoteModule {}
