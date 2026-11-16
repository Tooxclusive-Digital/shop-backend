import { Module } from '@nestjs/common';
import { DealAccessService } from 'src/domains/pipeline/deal-access.service';
import { CustomerSummaryService } from './customer-summary.service';

/**
 * The customer page's summary. DealAccessService is provided here rather
 * than imported with the pipeline module: it needs only the database, and
 * keeps the page to the same deal visibility rule as the board.
 */
@Module({
  providers: [CustomerSummaryService, DealAccessService],
  exports: [CustomerSummaryService],
})
export class CustomerSummaryModule {}
