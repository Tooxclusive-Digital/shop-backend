import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, asc, eq, sql } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { CacheService } from 'src/infrastructure/cache/cache.service';
import { shippingOptions } from 'src/infrastructure/drizzle/schema';
import { CompanySettingsService } from 'src/domains/company-settings/company-settings.service';
import { CreateShippingOptionInput } from '../input/create-shipping-option.type';
import { UpdateShippingOptionInput } from '../input/update-shipping-option.type';

@Injectable()
export class ShippingOptionsService {
  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly cache: CacheService,
    private readonly companySettings: CompanySettingsService,
  ) {}

  async list(companyId: string, storeId: string) {
    return this.cache.getOrSetVersioned(
      companyId,
      ['shipping', 'options', 'v1', storeId],
      async () => {
        return this.db
          .select()
          .from(shippingOptions)
          .where(
            and(
              eq(shippingOptions.companyId, companyId),
              eq(shippingOptions.storeId, storeId),
            ),
          )
          .orderBy(
            asc(shippingOptions.sortOrder),
            asc(shippingOptions.createdAt),
          )
          .execute();
      },
    );
  }

  async listForState(
    companyId: string,
    storeId: string,
    state?: string,
    countryCode?: string,
  ) {
    return this.cache.getOrSetVersioned(
      companyId,
      [
        'shipping',
        'options',
        'storefront',
        'v2',
        storeId,
        countryCode ?? '__any__',
        state ?? '__all__',
      ],
      async () => {
        const baseWhere = and(
          eq(shippingOptions.companyId, companyId),
          eq(shippingOptions.storeId, storeId),
          eq(shippingOptions.isActive, true),
        );

        // A null countryCode on the option means "any country" (catch-all),
        // same pattern as the existing empty-states catch-all below.
        const countryFilter = countryCode
          ? sql`${shippingOptions.countryCode} IS NULL OR ${shippingOptions.countryCode} = ${countryCode}`
          : undefined;

        if (!state) {
          return this.db
            .select()
            .from(shippingOptions)
            .where(countryFilter ? and(baseWhere, countryFilter) : baseWhere)
            .orderBy(asc(shippingOptions.sortOrder))
            .execute();
        }

        return this.db
          .select()
          .from(shippingOptions)
          .where(
            and(
              baseWhere,
              ...(countryFilter ? [countryFilter] : []),
              sql`${shippingOptions.states} = '[]'::jsonb OR ${shippingOptions.states} @> ${JSON.stringify([state])}::jsonb`,
            ),
          )
          .orderBy(asc(shippingOptions.sortOrder))
          .execute();
      },
    );
  }

  async getById(id: string, companyId: string) {
    const [option] = await this.db
      .select()
      .from(shippingOptions)
      .where(
        and(
          eq(shippingOptions.id, id),
          eq(shippingOptions.companyId, companyId),
        ),
      )
      .limit(1)
      .execute();
    if (!option) throw new NotFoundException('Shipping option not found');
    return option;
  }

  async create(
    companyId: string,
    storeId: string,
    dto: CreateShippingOptionInput,
  ) {
    const [option] = await this.db
      .insert(shippingOptions)
      .values({
        companyId,
        storeId,
        name: dto.name,
        countryCode: dto.countryCode ?? null,
        states: dto.states ?? [],
        price: dto.price != null ? String(dto.price) : '0',
        isActive: dto.isActive ?? true,
        sortOrder: dto.sortOrder ?? 0,
      })
      .returning()
      .execute();

    await this.cache.bumpCompanyVersion(companyId);

    await this.companySettings.markOnboardingStep(
      companyId,
      'shipping_setup_complete',
      true,
    );

    return option;
  }

  async update(id: string, companyId: string, dto: UpdateShippingOptionInput) {
    await this.getById(id, companyId);

    const patch: Record<string, any> = { updatedAt: new Date() };
    if (dto.name !== undefined) patch.name = dto.name;
    if (dto.countryCode !== undefined) patch.countryCode = dto.countryCode;
    if (dto.states !== undefined) patch.states = dto.states;
    if (dto.price !== undefined) patch.price = String(dto.price);
    if (dto.isActive !== undefined) patch.isActive = dto.isActive;
    if (dto.sortOrder !== undefined) patch.sortOrder = dto.sortOrder;

    const [updated] = await this.db
      .update(shippingOptions)
      .set(patch)
      .where(
        and(
          eq(shippingOptions.id, id),
          eq(shippingOptions.companyId, companyId),
        ),
      )
      .returning()
      .execute();

    await this.cache.bumpCompanyVersion(companyId);
    return updated;
  }

  async remove(id: string, companyId: string) {
    await this.getById(id, companyId);

    await this.db
      .delete(shippingOptions)
      .where(
        and(
          eq(shippingOptions.id, id),
          eq(shippingOptions.companyId, companyId),
        ),
      )
      .execute();

    await this.cache.bumpCompanyVersion(companyId);
    return { ok: true };
  }

  async toggle(id: string, companyId: string) {
    const existing = await this.getById(id, companyId);

    const [updated] = await this.db
      .update(shippingOptions)
      .set({
        isActive: !existing.isActive,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(shippingOptions.id, id),
          eq(shippingOptions.companyId, companyId),
        ),
      )
      .returning()
      .execute();

    await this.cache.bumpCompanyVersion(companyId);
    return updated;
  }
}
