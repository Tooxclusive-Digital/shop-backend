import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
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
  private readonly logger = new Logger(AssistantVoiceService.name);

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
    const { hint, currency } = await this.hint(companyId, storeId);
    const out = await this.ai.post<{ text: string }>(
      '/assistant/transcribe',
      { audio: audio.toString('base64'), mimeType: type, hint, currency },
      'Couldn’t make out that recording. Try again.',
    );
    // Sizes only, never words: enough to tell a silent clip from speech.
    this.logger.log(
      `Transcribed ${audio.length} bytes of ${type}: ${out.text ? `${out.text.length} characters` : 'nothing heard'}`,
    );
    return out;
  }

  /**
   * The store's own words, as a plain list: its name, locations, categories
   * and products (the most recently changed first). Labels like "Products:"
   * read to the model as text to repeat, and on a silent clip it did.
   * The currency goes separately, so "fifty thousand" is in the store's
   * money. Customers' names aren't sent.
   */
  async hint(
    companyId: string,
    storeId: string,
  ): Promise<{ hint: string; currency: string }> {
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

    const names = [
      store.name,
      ...locations.map((l) => l.name),
      ...cats.map((c) => c.name),
      ...items.map((p) => p.name),
    ];
    let hint = '';
    for (const name of [...new Set(names)]) {
      const next = hint ? `${hint}, ${name}` : name;
      if (next.length > MAX_HINT) break;
      hint = next;
    }
    return {
      hint,
      currency: (store.currency || 'NGN').toUpperCase().slice(0, 3),
    };
  }
}
