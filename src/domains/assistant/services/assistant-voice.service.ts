import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, desc, eq, isNull, ne } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  categories,
  inventoryLocations,
  products,
  stores,
} from 'src/infrastructure/drizzle/schema';
import { AiServiceClient } from 'src/infrastructure/ai-service/ai-service.client';

/** What a browser records (MediaRecorder): webm on Chrome, mp4 on Safari. */
export const VOICE_TYPES = [
  'audio/webm',
  'audio/ogg',
  'audio/mp4',
  'audio/mpeg',
  'audio/wav',
  'audio/x-m4a',
];
/** About a minute of speech. */
export const MAX_VOICE_BYTES = 2 * 1024 * 1024;
const MAX_HINT = 1500;
const MAX_PRODUCTS = 150;

/**
 * A spoken command for the AI Assistant, as text for the merchant to check
 * before sending (workspace/docs/assistant-voice/plan.md). The audio goes
 * to shop-ai for this one call and is never kept. The store's own words go
 * with it, so names like "Linea towel" come out right.
 */
@Injectable()
export class AssistantVoiceService {
  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly ai: AiServiceClient,
  ) {}

  async transcribe(
    companyId: string,
    storeId: string,
    audio: Buffer,
    mimeType: string,
  ): Promise<{ text: string }> {
    const type = mimeType.split(';')[0].trim().toLowerCase();
    if (!VOICE_TYPES.includes(type)) {
      throw new BadRequestException('That kind of recording isn’t supported.');
    }
    if (!audio.length) throw new BadRequestException('Nothing was recorded.');
    if (audio.length > MAX_VOICE_BYTES) {
      throw new BadRequestException(
        'The recording is too long: keep it under a minute.',
      );
    }
    const hint = await this.hint(companyId, storeId);
    return this.ai.post<{ text: string }>(
      '/assistant/transcribe',
      { audio: audio.toString('base64'), mimeType: type, hint },
      'Couldn’t make out that recording. Try again.',
    );
  }

  /**
   * The store's own words: its name and currency, locations, categories
   * and products (the most recently changed first). The currency keeps
   * "fifty thousand" in the store's money, not naira by default.
   * Customers' names aren't sent.
   */
  async hint(companyId: string, storeId: string): Promise<string> {
    const [store] = await this.db
      .select({ name: stores.name, currency: stores.defaultCurrency })
      .from(stores)
      .where(and(eq(stores.companyId, companyId), eq(stores.id, storeId)))
      .limit(1)
      .execute();
    if (!store) throw new NotFoundException('Store not found');

    const [locations, cats, items] = await Promise.all([
      this.db
        .select({ name: inventoryLocations.name })
        .from(inventoryLocations)
        .where(
          and(
            eq(inventoryLocations.companyId, companyId),
            eq(inventoryLocations.storeId, storeId),
            eq(inventoryLocations.isActive, true),
          ),
        )
        .orderBy(asc(inventoryLocations.name))
        .execute(),
      this.db
        .select({ name: categories.name })
        .from(categories)
        .where(
          and(
            eq(categories.companyId, companyId),
            eq(categories.storeId, storeId),
            isNull(categories.deletedAt),
          ),
        )
        .orderBy(asc(categories.name))
        .limit(40)
        .execute(),
      this.db
        .select({ name: products.name })
        .from(products)
        .where(
          and(
            eq(products.companyId, companyId),
            eq(products.storeId, storeId),
            isNull(products.deletedAt),
            ne(products.status, 'archived'),
          ),
        )
        .orderBy(desc(products.updatedAt))
        .limit(MAX_PRODUCTS)
        .execute(),
    ]);

    const list = (label: string, names: { name: string }[]) =>
      names.length ? `${label}: ${names.map((n) => n.name).join(', ')}.` : '';
    return [
      `${store.name}. Money is in ${store.currency || 'NGN'}.`,
      list('Locations', locations),
      list('Categories', cats),
      list('Products', items),
    ]
      .filter(Boolean)
      .join(' ')
      .slice(0, MAX_HINT);
  }
}
