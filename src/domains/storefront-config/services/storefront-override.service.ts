import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, eq, inArray } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { CacheService } from 'src/infrastructure/cache/cache.service';
import {
  storefrontBases,
  storefrontOverrides,
  storefrontThemes,
  stores,
} from 'src/infrastructure/drizzle/schema';
import { UpsertStorefrontOverrideInput } from '../input/upsert-storefront-override.type';
import {
  StorefrontConfigV1Schema,
  StorefrontOverridesV1Schema, // ✅ add this export from ../schema
} from '../schema';
import { StorefrontConfigService } from './storefront-config.service';
import { validateOrThrowZod } from '../validators/validate-or-throw-zod';
import { StorefrontRevalidateService } from './storefront-revalidate.service';
import { AuditLogService } from 'src/infrastructure/audit/audit-log.service';
import { CompanySettingsService } from 'src/domains/company-settings/company-settings.service';

/**
 * The general themes, by key. Each draws every homepage section the others
 * start with, and leaves out the odd one it has no drawing for without a
 * gap, so a store's homepage carries over between any two of them. A new
 * general theme belongs here too.
 */
const GENERAL_THEME_KEYS = new Set(['modave', 'venam', 'adire', 'balogun']);

/** Suku and Asiko: each leaves out a section only the other draws. */
const BOOKING_THEME_KEYS = new Set(['calla', 'clair']);

@Injectable()
export class StorefrontOverrideService {
  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly cache: CacheService,
    private readonly storefrontConfigService: StorefrontConfigService,
    private readonly storefrontRevalidateService: StorefrontRevalidateService,
    private readonly companySettings: CompanySettingsService,
    private readonly auditService: AuditLogService,
  ) {}

  /**
   * Deep-merges b into a. Arrays and non-plain-object values are replaced
   * wholesale (matches admin editors that always send a section's full
   * array, e.g. pages.home.sections) — only plain objects merge key by
   * key, so a partial payload (e.g. { home: { hero } }) can't blow away
   * sibling keys (home.sections, pages.about, pages.contact, ...) that
   * weren't part of this particular save.
   */
  private static deepMerge(a: unknown, b: unknown): unknown {
    const isPlainObject = (v: unknown): v is Record<string, unknown> =>
      !!v && typeof v === 'object' && !Array.isArray(v);

    if (!isPlainObject(a) || !isPlainObject(b)) return b ?? a;

    const out: Record<string, unknown> = { ...a };
    for (const key of Object.keys(b)) {
      out[key] = StorefrontOverrideService.deepMerge(a[key], b[key]);
    }
    return out;
  }

  /**
   * Mirrors setup.service.ts's getDefaultBaseId — same 'default-v1' key
   * lookup. Needed here because a store created via the plain
   * "add store" flow (stores.service.ts createStore) never runs the
   * onboarding wizard, so it has no storefront_overrides row and no
   * baseId to fall back on. Without this, a first-time upsertOverride
   * call that omits baseId hit the storefront_overrides.base_id NOT NULL
   * constraint directly as a raw Postgres error instead of a clean
   * default/rejection.
   */
  /**
   * Do two theme presets disagree about which home-section types they use?
   *
   * Used to decide whether a theme switch has to clear the merchant's
   * `pages` snapshot. Sections are the only theme-shaped part of an
   * override: the array replaces wholesale rather than merging, so
   * carrying sections into a theme that cannot render them would leave a
   * homepage that silently drops them and can never recover the new
   * theme's own defaults.
   *
   * Never between two booking themes, or two general ones: they draw the
   * same sections, however much their presets differ. For any other pair
   * it compares the presets, since no column records which types a theme
   * renders. That is deliberately conservative in one direction: a preset
   * can leave out a type its theme does render, so two themes can look
   * different here while both render everything. The cost of a false
   * positive is one cleared homepage on switch; the cost of a false
   * negative is a permanently broken one. Erring toward the recoverable
   * failure.
   *
   * Either theme missing (or having no sections) counts as compatible —
   * there is nothing to conflict with.
   */
  private async themesHaveDifferentSections(
    fromThemeId: string | null,
    toThemeId: string,
  ): Promise<boolean> {
    if (!fromThemeId) return false;

    const rows = await this.db.query.storefrontThemes.findMany({
      where: inArray(storefrontThemes.id, [fromThemeId, toThemeId]),
      columns: { id: true, key: true, pages: true },
    });
    if (
      rows.length === 2 &&
      [GENERAL_THEME_KEYS, BOOKING_THEME_KEYS].some((family) =>
        rows.every((row) => family.has(row.key)),
      )
    )
      return false;

    const sectionTypes = (themeId: string): Set<string> => {
      const row = rows.find((r) => r.id === themeId);
      const sections = (row?.pages as any)?.home?.sections;
      if (!Array.isArray(sections)) return new Set<string>();
      return new Set(
        sections
          .map((s: any) => s?.type)
          .filter((t: unknown): t is string => typeof t === 'string'),
      );
    };

    const from = sectionTypes(fromThemeId);
    const to = sectionTypes(toThemeId);

    // Nothing to carry over, or nothing to carry into.
    if (from.size === 0 || to.size === 0) return false;

    // Only the types the merchant might be carrying matter: the target
    // gaining sections the old theme lacked is harmless.
    for (const type of from) {
      if (!to.has(type)) return true;
    }
    return false;
  }

  private async getDefaultBaseId() {
    const [base] = await this.db
      .select({ id: storefrontBases.id })
      .from(storefrontBases)
      .where(
        and(
          eq(storefrontBases.key, 'default-v1'),
          eq(storefrontBases.isActive, true),
        ),
      )
      .limit(1)
      .execute();

    if (!base?.id) {
      throw new BadRequestException('No default storefront base found');
    }

    return base.id;
  }

  private async assertStore(storeId: string) {
    const store = await this.db.query.stores.findFirst({
      where: eq(stores.id, storeId),
      columns: { id: true, companyId: true } as any,
    });
    if (!store) throw new NotFoundException('Store not found');
    return store as any;
  }

  async getPublishedOverride(companyId: string, storeId: string) {
    return this.getOverride(companyId, storeId, 'published');
  }

  /**
   * Raw override row for either status. The DRAFT variant is what section
   * editors must read before writing back — upsertOverride replaces each
   * top-level section wholesale, so writes must be based on the raw draft
   * (not the resolved config) to avoid wiping sibling keys.
   */
  async getOverride(
    companyId: string,
    storeId: string,
    status: 'draft' | 'published' = 'published',
  ) {
    await this.assertStore(storeId);
    return this.db.query.storefrontOverrides.findFirst({
      where: and(
        eq(storefrontOverrides.companyId, companyId),
        eq(storefrontOverrides.storeId, storeId),
        eq(storefrontOverrides.status, status as any),
      ),
    });
  }

  /**
   * Validates only the override payload (NOT the resolved config).
   * This prevents garbage/unknown keys from being saved (draft or published),
   * and ensures admin can only edit allowed fields.
   */
  private validateOverridePayloadOrThrow(input: {
    theme?: unknown;
    ui?: unknown;
    seo?: unknown;
    header?: unknown;
    footer?: unknown;
    pages?: unknown;
  }) {
    try {
      StorefrontOverridesV1Schema.parse(input);
    } catch (err) {
      validateOrThrowZod(err, 'storefront.override.payload');
    }
  }

  /**
   * Upsert draft OR published override.
   * - If status="draft", it creates/updates draft row.
   * - If status="published", it creates/updates published row.
   */
  async upsertOverride(
    companyId: string,
    storeId: string,
    dto: UpsertStorefrontOverrideInput,
  ) {
    const store = await this.assertStore(storeId);
    const status = dto.status ?? 'draft';

    // ✅ Validate the override payload BEFORE writing to DB.
    // Only include keys that are present on this request, so partial updates work.
    this.validateOverridePayloadOrThrow({
      ...(dto.theme !== undefined ? { theme: dto.theme } : {}),
      ...(dto.ui !== undefined ? { ui: dto.ui } : {}),
      ...(dto.seo !== undefined ? { seo: dto.seo } : {}),
      ...(dto.header !== undefined ? { header: dto.header } : {}),
      ...(dto.footer !== undefined ? { footer: dto.footer } : {}),
      ...(dto.pages !== undefined ? { pages: dto.pages } : {}),
    });

    // Fetch the existing row so partial payloads (e.g. just pages.home.hero)
    // deep-merge into what's already saved instead of blowing away sibling
    // keys (pages.home.sections, pages.about, theme.colors, ...) that
    // weren't part of this particular request.
    const existing = await this.db.query.storefrontOverrides.findFirst({
      where: and(
        eq(storefrontOverrides.companyId, store.companyId),
        eq(storefrontOverrides.storeId, storeId),
        eq(storefrontOverrides.status, status as any),
      ),
    });

    const merge = StorefrontOverrideService.deepMerge;

    const isThemeChange =
      dto.themeId !== undefined &&
      existing !== undefined &&
      dto.themeId !== existing.themeId;

    // A theme switch used to wipe pages/theme/ui/seo/header/footer to {}.
    // The risk it guarded against is real but narrow: arrays (like
    // pages.home.sections) replace wholesale rather than merge, so a
    // snapshot full of section types the NEW theme cannot render would
    // permanently shadow that theme's own sections.
    //
    // But it only applies between themes with genuinely different section
    // vocabularies. The general themes (modave, venam, adire, balogun)
    // draw the same sections, so a homepage carries over between them.
    // The booking themes (calla, clair, andrea) and the custom builds
    // (lsahome, serene, greysteed) have sections of their own.
    //
    // Wiping unconditionally therefore destroyed a merchant's colours,
    // fonts, logo, SEO, nav and footer on every switch, for a danger that
    // could not occur. Now the reset happens only when the two themes'
    // presets actually disagree about section types — and even then it
    // spares the fields that carry no theme-specific structure.
    const needsPagesReset =
      isThemeChange &&
      (await this.themesHaveDifferentSections(existing!.themeId, dto.themeId!));

    // seo/theme/ui/header/footer are keyed the same across every theme
    // (title, colours, fonts, nav, social...), so they always carry over.
    // Only pages is shaped by the theme, and only it is ever cleared.
    const baseForMerge = needsPagesReset
      ? { ...existing, pages: {} }
      : existing;

    // update if exists
    const [updated] = await this.db
      .update(storefrontOverrides)
      .set({
        ...(dto.baseId !== undefined ? { baseId: dto.baseId } : {}),
        ...(dto.themeId !== undefined ? { themeId: dto.themeId } : {}),
        ...(dto.theme !== undefined
          ? { theme: merge(baseForMerge?.theme, dto.theme) }
          : {}),
        ...(dto.ui !== undefined
          ? { ui: merge(baseForMerge?.ui, dto.ui) }
          : {}),
        ...(dto.seo !== undefined
          ? { seo: merge(baseForMerge?.seo, dto.seo) }
          : {}),
        ...(dto.header !== undefined
          ? { header: merge(baseForMerge?.header, dto.header) }
          : {}),
        ...(dto.footer !== undefined
          ? { footer: merge(baseForMerge?.footer, dto.footer) }
          : {}),
        ...(needsPagesReset && dto.pages === undefined ? { pages: {} } : {}),
        ...(dto.pages !== undefined
          ? { pages: merge(baseForMerge?.pages, dto.pages) }
          : {}),
        ...(status === 'published' ? { publishedAt: new Date() } : {}),
        updatedAt: new Date(),
      } as any)
      .where(
        and(
          eq(storefrontOverrides.companyId, store.companyId),
          eq(storefrontOverrides.storeId, storeId),
          eq(storefrontOverrides.status, status as any),
        ),
      )
      .returning()
      .execute();

    if (status === 'published') {
      await this.storefrontRevalidateService.revalidateStorefront(storeId);
    }

    if (updated) {
      await this.cache.bumpCompanyVersion(store.companyId);
      return updated;
    }

    // insert if not exists — fall back to the default base when the
    // caller didn't supply one, mirroring setup.service.ts's onboarding
    // defaults, instead of hitting the base_id NOT NULL constraint.
    const baseId = dto.baseId ?? (await this.getDefaultBaseId());

    const [created] = await this.db
      .insert(storefrontOverrides)
      .values({
        companyId: store.companyId,
        storeId,
        baseId,
        themeId: dto.themeId ?? null,
        theme: dto.theme ?? {},
        ui: dto.ui ?? {},
        seo: dto.seo ?? {},
        header: dto.header ?? {},
        footer: dto.footer ?? {},
        pages: dto.pages ?? {},
        status: status as any,
        publishedAt: status === 'published' ? new Date() : null,
        updatedAt: new Date(),
      } as any)
      .returning()
      .execute();

    if (status === 'published') {
      await this.storefrontRevalidateService.revalidateStorefront(storeId);
    }

    await this.cache.bumpCompanyVersion(store.companyId);
    return created;
  }

  /**
   * Publish draft -> published (optional workflow):
   * - copy draft row fields into published row
   * - keeps baseId/themeId consistent
   * - validate:
   *   1) the override shape (admin-allowed subset)
   *   2) the resolved config shape (StorefrontConfigV1Schema)
   */
  async publishDraft(companyId: string, storeId: string) {
    const store = await this.assertStore(storeId);

    const draft = await this.db.query.storefrontOverrides.findFirst({
      where: and(
        eq(storefrontOverrides.storeId, storeId),
        eq(storefrontOverrides.status, 'draft' as any),
      ),
    });
    if (!draft) throw new NotFoundException('Draft override not found');

    // ✅ Validate the override data stored in draft (defensive: DB may contain older invalid rows)
    this.validateOverridePayloadOrThrow({
      theme: draft.theme ?? {},
      ui: draft.ui ?? {},
      seo: draft.seo ?? {},
      header: draft.header ?? {},
      footer: draft.footer ?? {},
      pages: draft.pages ?? {},
    });

    const candidateOverride = {
      baseId: draft.baseId,
      themeId: draft.themeId,
      theme: draft.theme,
      ui: draft.ui,
      seo: draft.seo,
      header: draft.header,
      footer: draft.footer,
      pages: draft.pages,
    };

    // Resolve config (base + theme + candidate override)
    const resolved = await this.storefrontConfigService.resolveForStore(
      storeId,
      {
        baseId: draft.baseId,
        themeId: draft.themeId,
        theme: draft.theme,
        ui: draft.ui,
        seo: draft.seo,
        header: draft.header,
        footer: draft.footer,
        pages: draft.pages,
      },
    );

    // ✅ Validate the FINAL resolved runtime config
    try {
      StorefrontConfigV1Schema.parse(resolved);
    } catch (err) {
      validateOrThrowZod(err, 'storefront.publish.resolved');
    }

    // ✅ Now publish (upsert into published)
    await this.upsertOverride(companyId, storeId, {
      status: 'published',
      baseId: candidateOverride.baseId,
      themeId: candidateOverride.themeId,
      theme: candidateOverride.theme,
      ui: candidateOverride.ui,
      seo: candidateOverride.seo,
      header: candidateOverride.header,
      footer: candidateOverride.footer,
      pages: candidateOverride.pages,
    });

    await this.cache.bumpCompanyVersion(store.companyId);

    // The config itself is already correctly saved and cache-busted above
    // regardless of what happens next — revalidation only refreshes
    // tag-cached catalog/collections/services/blog data on the live site,
    // so its failure must never fail the publish itself. But it WAS
    // previously swallowed silently in every failure case (missing
    // secret, no domain configured yet, network error, non-2xx), so the
    // merchant always saw "Published" even when the live site's cached
    // catalog data wasn't actually poked to refresh. Surface it instead.
    const revalidated =
      await this.storefrontRevalidateService.revalidateStorefront(storeId);

    await this.companySettings.markOnboardingStep(
      companyId,
      'online_store_customization_complete',
      true,
    );

    return { ok: true, revalidated };
  }

  /** The merchant has taken the online shop offline. */
  async isPaused(storeId: string): Promise<boolean> {
    const [store] = await this.db
      .select({ pausedAt: stores.storefrontPausedAt })
      .from(stores)
      .where(eq(stores.id, storeId))
      .limit(1)
      .execute();
    return !!store?.pausedAt;
  }

  /**
   * Takes the online shop offline, or opens it again. The published design
   * stays as it is, so opening again brings back exactly the same shop.
   */
  async setPaused(
    user: { id: string; companyId: string },
    storeId: string,
    paused: boolean,
    ip: string,
  ) {
    const { companyId } = user;
    if (paused && !(await this.getPublishedOverride(companyId, storeId)))
      throw new BadRequestException('This shop is not open yet.');

    const [store] = await this.db
      .update(stores)
      .set({ storefrontPausedAt: paused ? new Date() : null })
      .where(and(eq(stores.companyId, companyId), eq(stores.id, storeId)))
      .returning({ id: stores.id })
      .execute();
    if (!store) throw new NotFoundException('Store not found');

    await this.auditService.logAction({
      action: 'update',
      entity: 'store',
      entityId: storeId,
      userId: user.id,
      ipAddress: ip,
      details: paused
        ? 'Took the online shop offline'
        : 'Opened the online shop again',
      changes: { companyId, storeId, paused },
    });
    return { paused };
  }

  async getStorefrontOverrideStatus(companyId: string, storeId: string) {
    const store = await this.db.query.stores.findFirst({
      where: eq(stores.id, storeId),
    });
    if (!store) throw new NotFoundException('Store not found');

    const published = await this.db.query.storefrontOverrides.findFirst({
      where: and(
        eq(storefrontOverrides.companyId, companyId),
        eq(storefrontOverrides.storeId, storeId),
        eq(storefrontOverrides.status, 'published' as any),
      ),
      columns: {
        id: true,
        themeId: true,
        baseId: true,
        updatedAt: true,
        createdAt: true,
      },
    });

    const draft = await this.db.query.storefrontOverrides.findFirst({
      where: and(
        eq(storefrontOverrides.storeId, storeId),
        eq(storefrontOverrides.status, 'draft' as any),
      ),
      columns: {
        id: true,
        themeId: true,
        baseId: true,
        updatedAt: true,
        createdAt: true,
      },
    });

    const requireThemeMode = (
      process.env.STOREFRONT_REQUIRE_THEME_MODE ?? 'published'
    ).toLowerCase();

    const requireTheme =
      requireThemeMode === 'always'
        ? true
        : requireThemeMode === 'override'
          ? !!(draft ?? published)
          : requireThemeMode === 'published'
            ? !!published
            : false;

    return {
      storeId,
      requireTheme,
      published: published
        ? {
            exists: true,
            themeId: published.themeId ?? null,
            baseId: published.baseId ?? null,
            updatedAt: published.updatedAt ?? null,
            createdAt: published.createdAt ?? null,
          }
        : {
            exists: false,
            themeId: null,
            baseId: null,
            updatedAt: null,
            createdAt: null,
          },

      draft: draft
        ? {
            exists: true,
            themeId: draft.themeId ?? null,
            baseId: draft.baseId ?? null,
            updatedAt: draft.updatedAt ?? null,
            createdAt: draft.createdAt ?? null,
          }
        : {
            exists: false,
            themeId: null,
            baseId: null,
            updatedAt: null,
            createdAt: null,
          },

      // handy computed flags for UI
      isLive: !!published?.themeId, // “we have a published theme”
      // Published, but taken offline by the merchant.
      isPaused: !!published && !!store.storefrontPausedAt,
      // Pending changes worth previewing: no publish yet, or the draft was
      // saved more recently than the last publish.
      hasDraftChanges:
        !!draft &&
        (!published?.updatedAt ||
          (draft.updatedAt?.getTime() ?? 0) > published.updatedAt.getTime()),
      publishedThemeId: published?.themeId ?? null,
      draftThemeId: draft?.themeId ?? null,
    };
  }
}
