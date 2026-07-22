import { Injectable, Inject } from '@nestjs/common';
import { and, desc, eq, isNull, or } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { quoteBranding } from 'src/infrastructure/drizzle/schema';
import { UpsertQuoteBrandingInput } from './input/upsert-quote-branding.type';

function pickProvided<T>(dto: any, key: string, fallback: T): T {
  return Object.prototype.hasOwnProperty.call(dto, key) ? dto[key] : fallback;
}

@Injectable()
export class QuoteBrandingService {
  constructor(@Inject(DRIZZLE) private readonly db: db) {}

  async getBranding(companyId: string, storeId?: string | null) {
    const rows = await this.db
      .select()
      .from(quoteBranding)
      .where(
        and(
          eq(quoteBranding.companyId, companyId),
          storeId
            ? or(
                eq(quoteBranding.storeId, storeId),
                isNull(quoteBranding.storeId),
              )
            : isNull(quoteBranding.storeId),
        ),
      )
      .orderBy(desc(quoteBranding.storeId))
      .execute();

    return rows[0] ?? null;
  }

  async upsertBranding(companyId: string, dto: UpsertQuoteBrandingInput) {
    const storeId = dto.storeId ?? null;

    const whereClause = storeId
      ? and(
          eq(quoteBranding.companyId, companyId),
          eq(quoteBranding.storeId, storeId),
        )
      : and(
          eq(quoteBranding.companyId, companyId),
          isNull(quoteBranding.storeId),
        );

    const [existing] = await this.db
      .select()
      .from(quoteBranding)
      .where(whereClause)
      .execute();

    if (!existing) {
      const [created] = await this.db
        .insert(quoteBranding)
        .values({
          companyId,
          storeId,
          bannerUrl: pickProvided(dto, 'bannerUrl', null),
          altPaymentMethod: pickProvided(dto, 'altPaymentMethod', null),
          footerNote: pickProvided(dto, 'footerNote', null),
        })
        .returning()
        .execute();

      return created;
    }

    const [updated] = await this.db
      .update(quoteBranding)
      .set({
        bannerUrl: pickProvided(dto, 'bannerUrl', existing.bannerUrl),
        altPaymentMethod: pickProvided(
          dto,
          'altPaymentMethod',
          existing.altPaymentMethod,
        ),
        footerNote: pickProvided(dto, 'footerNote', existing.footerNote),
        updatedAt: new Date(),
      })
      .where(whereClause)
      .returning()
      .execute();

    return updated;
  }
}
