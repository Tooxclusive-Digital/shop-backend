import { Inject, Injectable } from '@nestjs/common';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { loadStockCover, planRebalance } from '../stock-planning';

/**
 * Stock planning for the inventory pages (stock-planning.ts): the lines
 * Rebalance Suggestions proposes between two locations, for the new
 * transfer page to start from.
 */
@Injectable()
export class StockPlanningService {
  constructor(@Inject(DRIZZLE) private readonly db: db) {}

  async transferSuggestions(
    companyId: string,
    opts: {
      fromLocationId: string;
      toLocationId: string;
      since: Date;
      until: Date;
      storeId?: string;
    },
  ) {
    const lines = await loadStockCover(this.db, {
      companyId,
      storeId: opts.storeId,
      from: opts.since,
      to: opts.until,
    });
    const { moves } = planRebalance(lines);
    const named = new Map(lines.map((l) => [l.variantId, l]));
    return moves
      .filter(
        (m) =>
          m.fromLocationId === opts.fromLocationId &&
          m.toLocationId === opts.toLocationId,
      )
      .map((m) => {
        const l = named.get(m.variantId);
        return {
          productVariantId: m.variantId,
          quantity: m.qty,
          productName: l?.product ?? null,
          variantTitle: l?.variant || null,
          sku: l?.sku || null,
        };
      })
      .sort((a, b) =>
        `${a.productName} ${a.variantTitle}`.localeCompare(
          `${b.productName} ${b.variantTitle}`,
        ),
      );
  }
}
