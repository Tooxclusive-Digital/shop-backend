import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { CacheService } from 'src/infrastructure/cache/cache.service';
import {
  shippingOptions,
  shippingOptionWeightTiers,
} from 'src/infrastructure/drizzle/schema';
import { CompanySettingsService } from 'src/domains/company-settings/company-settings.service';
import { CreateShippingOptionInput } from '../input/create-shipping-option.type';
import { UpdateShippingOptionInput } from '../input/update-shipping-option.type';
import {
  normalizeFreeShippingThreshold,
  normalizeWeightTiers,
  ShippingPricingMode,
} from '../pricing/shipping-option-pricing';
import { coversDestination } from '../coverage/region-match';

type ShippingOptionRow = typeof shippingOptions.$inferSelect;
type WeightTierRow = typeof shippingOptionWeightTiers.$inferSelect;

export type ShippingOptionWithTiers = ShippingOptionRow & {
  weightTiers: WeightTierRow[];
};

function parsePricingMode(v: unknown): ShippingPricingMode {
  if (v === 'flat' || v === 'weight') return v;
  throw new BadRequestException(
    'Pricing must be either a flat fee or priced by weight.',
  );
}

@Injectable()
export class ShippingOptionsService {
  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly cache: CacheService,
    private readonly companySettings: CompanySettingsService,
  ) {}

  /** Weight bands for many options in one query, grouped by option id. */
  async getTiersForOptions(
    companyId: string,
    optionIds: string[],
    tx: any = this.db,
  ): Promise<Map<string, WeightTierRow[]>> {
    const byOption = new Map<string, WeightTierRow[]>();
    if (!optionIds.length) return byOption;

    const rows: WeightTierRow[] = await tx
      .select()
      .from(shippingOptionWeightTiers)
      .where(
        and(
          eq(shippingOptionWeightTiers.companyId, companyId),
          inArray(shippingOptionWeightTiers.shippingOptionId, optionIds),
        ),
      )
      .orderBy(
        asc(shippingOptionWeightTiers.shippingOptionId),
        asc(shippingOptionWeightTiers.sortOrder),
      )
      .execute();

    for (const row of rows) {
      const list = byOption.get(row.shippingOptionId) ?? [];
      list.push(row);
      byOption.set(row.shippingOptionId, list);
    }
    return byOption;
  }

  private async withTiers(
    companyId: string,
    options: ShippingOptionRow[],
  ): Promise<ShippingOptionWithTiers[]> {
    const tiers = await this.getTiersForOptions(
      companyId,
      options.map((o) => o.id),
    );
    return options.map((o) => ({ ...o, weightTiers: tiers.get(o.id) ?? [] }));
  }

  async list(companyId: string, storeId: string) {
    return this.cache.getOrSetVersioned(
      companyId,
      // v2: rows now carry weightTiers — a new key so no reader gets a
      // cached v1 row without them.
      ['shipping', 'options', 'v2', storeId],
      async () => {
        const rows = await this.db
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
        return this.withTiers(companyId, rows);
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
        // v3: drops results cached by the old query, which could include
        // other stores' options.
        'v3',
        storeId,
        countryCode ?? '__any__',
        state ?? '__all__',
      ],
      async () => {
        // Coverage is matched in code, not SQL: a store has a handful of
        // options, and region names need normalizing ("FCT" vs "Abuja
        // Federal Capital Territory") that jsonb containment can't do.
        // The raw `a OR b` this replaced also escaped and()'s grouping,
        // so a state match skipped the company/store/active filters.
        const rows = await this.db
          .select()
          .from(shippingOptions)
          .where(
            and(
              eq(shippingOptions.companyId, companyId),
              eq(shippingOptions.storeId, storeId),
              eq(shippingOptions.isActive, true),
            ),
          )
          .orderBy(asc(shippingOptions.sortOrder))
          .execute();

        return rows.filter((option) =>
          coversDestination(option, { state, countryCode }),
        );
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

  async getByIdWithTiers(
    id: string,
    companyId: string,
  ): Promise<ShippingOptionWithTiers> {
    const option = await this.getById(id, companyId);
    const [withTiers] = await this.withTiers(companyId, [option]);
    return withTiers;
  }

  async create(
    companyId: string,
    storeId: string,
    dto: CreateShippingOptionInput,
  ) {
    const pricingMode = parsePricingMode(dto.pricingMode ?? 'flat');
    const freeShippingThreshold = normalizeFreeShippingThreshold(
      dto.freeShippingThreshold,
    );
    // Validate before writing anything. Bands sent with a flat option are
    // still stored, so a merchant switching to weight later keeps them.
    const tierRows =
      pricingMode === 'weight' || dto.weightTiers?.length
        ? normalizeWeightTiers(dto.weightTiers ?? [])
        : [];

    const option = await this.db.transaction(async (tx) => {
      const [created] = await tx
        .insert(shippingOptions)
        .values({
          companyId,
          storeId,
          name: dto.name,
          countryCode: dto.countryCode ?? null,
          states: dto.states ?? [],
          price: dto.price != null ? String(dto.price) : '0',
          pricingMode,
          freeShippingThreshold,
          isActive: dto.isActive ?? true,
          sortOrder: dto.sortOrder ?? 0,
        })
        .returning()
        .execute();

      if (tierRows.length) {
        await tx
          .insert(shippingOptionWeightTiers)
          .values(
            tierRows.map((t) => ({
              ...t,
              companyId,
              shippingOptionId: created.id,
            })),
          )
          .execute();
      }

      return created;
    });

    await this.cache.bumpCompanyVersion(companyId);

    await this.companySettings.markOnboardingStep(
      companyId,
      'shipping_setup_complete',
      true,
    );

    return this.getByIdWithTiers(option.id, companyId);
  }

  async update(id: string, companyId: string, dto: UpdateShippingOptionInput) {
    const existing = await this.getById(id, companyId);

    const patch: Record<string, any> = { updatedAt: new Date() };
    if (dto.name !== undefined) patch.name = dto.name;
    if (dto.countryCode !== undefined) patch.countryCode = dto.countryCode;
    if (dto.states !== undefined) patch.states = dto.states;
    if (dto.price !== undefined) patch.price = String(dto.price);
    if (dto.pricingMode !== undefined) {
      patch.pricingMode = parsePricingMode(dto.pricingMode);
    }
    if (dto.freeShippingThreshold !== undefined) {
      patch.freeShippingThreshold = normalizeFreeShippingThreshold(
        dto.freeShippingThreshold,
      );
    }
    if (dto.isActive !== undefined) patch.isActive = dto.isActive;
    if (dto.sortOrder !== undefined) patch.sortOrder = dto.sortOrder;

    const effectiveMode: ShippingPricingMode =
      patch.pricingMode ?? existing.pricingMode;
    const tierRows =
      dto.weightTiers !== undefined
        ? effectiveMode === 'weight' || dto.weightTiers.length
          ? normalizeWeightTiers(dto.weightTiers)
          : []
        : null;

    // Switching an option to weight pricing without sending bands is only
    // fine if it already has some.
    if (effectiveMode === 'weight' && tierRows === null) {
      const current = await this.getTiersForOptions(companyId, [id]);
      if (!current.get(id)?.length) {
        throw new BadRequestException(
          'Add at least one weight band to price this option by weight.',
        );
      }
    }

    await this.db.transaction(async (tx) => {
      await tx
        .update(shippingOptions)
        .set(patch)
        .where(
          and(
            eq(shippingOptions.id, id),
            eq(shippingOptions.companyId, companyId),
          ),
        )
        .execute();

      if (tierRows !== null) {
        await tx
          .delete(shippingOptionWeightTiers)
          .where(
            and(
              eq(shippingOptionWeightTiers.companyId, companyId),
              eq(shippingOptionWeightTiers.shippingOptionId, id),
            ),
          )
          .execute();

        if (tierRows.length) {
          await tx
            .insert(shippingOptionWeightTiers)
            .values(
              tierRows.map((t) => ({
                ...t,
                companyId,
                shippingOptionId: id,
              })),
            )
            .execute();
        }
      }
    });

    await this.cache.bumpCompanyVersion(companyId);
    return this.getByIdWithTiers(id, companyId);
  }

  async remove(id: string, companyId: string) {
    await this.getById(id, companyId);

    // Weight bands go with it (ON DELETE CASCADE).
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

    await this.db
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
      .execute();

    await this.cache.bumpCompanyVersion(companyId);
    return this.getByIdWithTiers(id, companyId);
  }
}
