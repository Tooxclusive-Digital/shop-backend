import { Inject, Injectable, Logger } from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { firstValueFrom } from 'rxjs';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db as DbType } from 'src/infrastructure/drizzle/types/drizzle';
import { exchangeRates } from 'src/infrastructure/drizzle/schema';
import { crossRates, isCurrencyCode, parseExchangeRateApi } from './fx-rates';

/** The currency every stored rate is quoted against. */
const STORED_BASE = 'USD';
const SOURCE = 'exchangerate-api';

export type DisplayRates = {
  /** Units of each currency per one unit of the store's currency. */
  rates: Record<string, number>;
  /** When the oldest of these rates was fetched; null if none exist. */
  updatedAt: Date | null;
};

/**
 * Daily exchange rates for showing prices in a shopper's currency.
 *
 * Display only: a shopper sees "≈ £24", pays in the store's currency, and
 * every cart, order, payment and report stays in it. Rates come from
 * ExchangeRate-API (one request a day, inside its free plan) and are
 * stored against USD, then crossed into whatever pair a store needs.
 */
@Injectable()
export class ExchangeRatesService {
  private readonly logger = new Logger(ExchangeRatesService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: DbType,
    private readonly http: HttpService,
  ) {}

  private apiKey() {
    return process.env.EXCHANGE_RATE_API_KEY?.trim() || null;
  }

  /**
   * Fetches the latest rates and overwrites the stored ones. On any
   * failure it logs and keeps what's already stored — yesterday's rate is
   * a far better "≈" than none — and returns null.
   */
  async refresh(): Promise<{ updated: number } | null> {
    const key = this.apiKey();
    if (!key) {
      this.logger.warn(
        'EXCHANGE_RATE_API_KEY is not set; display-currency rates were not refreshed',
      );
      return null;
    }

    try {
      const res = await firstValueFrom(
        this.http.get(
          `https://v6.exchangerate-api.com/v6/${encodeURIComponent(key)}/latest/${STORED_BASE}`,
          { timeout: 15_000 },
        ),
      );
      const quoted = parseExchangeRateApi(res.data);
      if (quoted.base !== STORED_BASE) {
        throw new Error(
          `expected rates against ${STORED_BASE}, got ${quoted.base}`,
        );
      }

      const fetchedAt = new Date();
      const rows = Object.entries(quoted.rates).map(([quote, rate]) => ({
        base: STORED_BASE,
        quote,
        rate: String(rate),
        source: SOURCE,
        publishedAt: quoted.publishedAt,
        fetchedAt,
      }));

      await this.db
        .insert(exchangeRates)
        .values(rows)
        .onConflictDoUpdate({
          target: [exchangeRates.base, exchangeRates.quote],
          set: {
            rate: sql`excluded.rate`,
            source: sql`excluded.source`,
            publishedAt: sql`excluded.published_at`,
            fetchedAt: sql`excluded.fetched_at`,
          },
        })
        .execute();

      this.logger.log(`Refreshed ${rows.length} exchange rates`);
      return { updated: rows.length };
    } catch (err: any) {
      this.logger.error(
        `Exchange rate refresh failed; keeping stored rates: ${err?.message ?? err}`,
      );
      return null;
    }
  }

  /** When rates were last fetched, or null if there are none yet. */
  async lastFetchedAt(): Promise<Date | null> {
    const [row] = await this.db
      .select({ fetchedAt: sql<Date | null>`max(${exchangeRates.fetchedAt})` })
      .from(exchangeRates)
      .where(eq(exchangeRates.base, STORED_BASE))
      .execute();
    return row?.fetchedAt ? new Date(row.fetchedAt) : null;
  }

  /**
   * Rates from a store's currency into the currencies it shows. Any code
   * without a stored rate is left out, so it isn't offered.
   */
  async getDisplayRates(from: string, to: string[]): Promise<DisplayRates> {
    const wanted = [...new Set([from, ...to])].filter(isCurrencyCode);
    if (!isCurrencyCode(from) || wanted.length < 2) {
      return { rates: {}, updatedAt: null };
    }

    const rows = await this.db
      .select({
        quote: exchangeRates.quote,
        rate: exchangeRates.rate,
        fetchedAt: exchangeRates.fetchedAt,
      })
      .from(exchangeRates)
      .where(
        and(
          eq(exchangeRates.base, STORED_BASE),
          inArray(exchangeRates.quote, wanted),
        ),
      )
      .execute();

    const baseRates: Record<string, number> = {};
    let oldest: Date | null = null;
    for (const row of rows) {
      const rate = Number(row.rate);
      if (rate > 0) baseRates[row.quote] = rate;
      const at = new Date(row.fetchedAt);
      if (!oldest || at < oldest) oldest = at;
    }

    const rates = crossRates(baseRates, STORED_BASE, from, to);
    return {
      rates,
      updatedAt: Object.keys(rates).length ? oldest : null,
    };
  }
}
