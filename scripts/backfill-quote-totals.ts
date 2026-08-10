// One-off script: recompute subtotalMinor/discountMinor/taxMinor/totalMinor
// for every existing quote, since those columns were added after quotes
// already existed and only get set by recalcQuoteTotalsTx going forward.
// Run once with: npx ts-node -r tsconfig-paths/register scripts/backfill-quote-totals.ts
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../src/app.module';
import { QuoteService } from '../src/domains/commerce/quote/quote.service';

async function run() {
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error', 'warn'],
  });

  try {
    const quoteService = app.get(QuoteService);
    const result = await quoteService.backfillAllQuoteTotals();
    console.log(
      `Backfilled totals for ${result.processed}/${result.total} quotes.`,
    );
  } finally {
    await app.close();
  }
}

run()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
