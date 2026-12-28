import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
  ConflictException,
} from '@nestjs/common';
import { and, eq, gt, inArray, isNull, ne, sql } from 'drizzle-orm';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import {
  appointments,
  companies,
  companySubscriptions,
  stores,
  storeDomains,
  userStoreAccess,
  invoiceSeries,
  orderSeries,
  quoteSeries,
} from 'src/infrastructure/drizzle/schema';
import { CacheService } from 'src/infrastructure/cache/cache.service';
import { AuditLogService } from 'src/infrastructure/audit/audit-log.service';
import { User } from 'src/domains/iam/types/user.type';
import { CreateStoreInput } from './input/create-store.type';
import { AwsService } from 'src/infrastructure/aws/aws.service';
import { UpdateStoreInput } from './input/update-store.type';
import { assertStoreCurrencyUnchanged } from './store-currency';
import { CompanySubscriptionsService } from 'src/domains/subscriptions/services/company-subscriptions.service';
import { assertWithinQuota } from 'src/domains/subscriptions/quota-limit';
import {
  isDemoCompanyDomain,
  isReservedDomain,
  reservedDomainMessage,
} from './reserved-subdomains';
import { isDemoCompany } from 'src/domains/companies/utils/demo-company';
import {
  insertDefaultWarehouse,
  insertDraftStorefrontOverride,
  storeInvoicePrefix,
} from './store-provisioning';
import { refreshStoreDomainHosts } from 'src/infrastructure/cors/store-domain-hosts';

@Injectable()
export class StoresService {
  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly cache: CacheService,
    private readonly auditService: AuditLogService,
    private readonly aws: AwsService,
    private readonly subscriptions: CompanySubscriptionsService,
  ) {}

  // --------------------------------------------------------------------------
  // Helpers
  // --------------------------------------------------------------------------

  private async findStoreByIdOrThrow(companyId: string, storeId: string) {
    const store = await this.db.query.stores.findFirst({
      where: and(eq(stores.companyId, companyId), eq(stores.id, storeId)),
    });

    if (!store) {
      throw new NotFoundException(`Store not found for company ${companyId}`);
    }

    return store;
  }

  private async ensureSlugUniqueForCompany(
    companyId: string,
    slug: string,
    ignoreStoreId?: string,
  ) {
    const existing = await this.db
      .select()
      .from(stores)
      .where(and(eq(stores.companyId, companyId), eq(stores.slug, slug)))
      .execute();

    if (existing.length === 0) return;

    // If we’re updating, allow the same store to keep its slug
    if (ignoreStoreId && existing[0].id === ignoreStoreId) return;

    throw new BadRequestException(
      `Slug "${slug}" is already in use for this company.`,
    );
  }

  /**
   * Which of these addresses this company can't take because they're
   * SalesCenta's own. The demo company may use demo.salescenta.com.
   */
  private async reservedFor(companyId: string, domains: string[]) {
    const reserved = domains.filter((d) => isReservedDomain(d));
    if (!reserved.some(isDemoCompanyDomain)) return reserved;
    return (await isDemoCompany(this.db, companyId))
      ? reserved.filter((d) => !isDemoCompanyDomain(d))
      : reserved;
  }

  // --------------------------------------------------------------------------
  // Stores (CRUD)
  // --------------------------------------------------------------------------

  async createStore(
    companyId: string,
    payload: CreateStoreInput,
    user?: User,
    ip?: string,
  ) {
    await this.ensureSlugUniqueForCompany(companyId, payload.slug);

    // The store's address, checked before anything is written: not one of
    // SalesCenta's own names, and not already any store's (domains are
    // unique across every company, so the database would refuse it).
    const domain = this.normalizeHost(payload.domain ?? '');
    if (domain) {
      if ((await this.reservedFor(companyId, [domain])).length) {
        throw new BadRequestException(reservedDomainMessage([domain]));
      }
      const [taken] = await this.db
        .select({ id: storeDomains.id })
        .from(storeDomains)
        .where(eq(storeDomains.domain, domain))
        .limit(1)
        .execute();
      if (taken) {
        throw new BadRequestException(
          `${domain} is already taken. Try another address.`,
        );
      }
    }

    // Same policy as team-member quota (see InvitationsService.verifyInvite):
    // reads the real underlying plan's numbers even while trialing —
    // quota is about actual resource usage, not which features are
    // unlocked, so a trial doesn't inflate it to Pro's store count. The
    // demo company has no limit: it opens a store per prospect.
    const sub = await this.subscriptions.getWithPlan(companyId);
    if (sub?.plan && !(await isDemoCompany(this.db, companyId))) {
      const [{ count: currentCount }] = await this.db
        .select({ count: sql<number>`count(*)::int` })
        .from(stores)
        .where(
          and(
            eq(stores.companyId, companyId),
            eq(stores.isActive, true),
            isNull(stores.deletedAt),
          ),
        )
        .execute();

      assertWithinQuota({
        quota: 'maxStores',
        current: currentCount,
        limit: sub.plan.features.maxStores,
        currentPlan: sub.plan.name,
        message: `Your ${sub.plan.name} plan is limited to ${sub.plan.features.maxStores} store${sub.plan.features.maxStores === 1 ? '' : 's'}. Upgrade to add more.`,
      });
    }

    const created = await this.db.transaction(async (tx) => {
      const [store] = await tx
        .insert(stores)
        .values({
          companyId,
          name: payload.name,
          slug: payload.slug,
          storeEmail: payload.storeEmail ?? null,
          defaultCurrency: payload.defaultCurrency ?? 'NGN',
          defaultLocale: payload.defaultLocale ?? 'en-US',
          isActive: payload.isActive ?? true,
          supportedCurrencies: payload.supportedCurrencies ?? ['NGN'],
          bookingsEnabled: !!payload.takesBookings,
          imageUrl: null,
          imageAltText: payload.imageAltText ?? null,
        })
        .returning()
        .execute();

      // Grant the creating user access to this store — without this, the
      // store exists but never appears in their /accessible-stores list
      // (the switcher's data source), since access is per-user, not
      // implied by company membership. Setup wizard already does this for
      // the first store; this path (Settings → Stores) was missing it.
      if (user?.id) {
        await tx
          .insert(userStoreAccess)
          .values({
            userId: user.id,
            storeId: store.id,
            grantedBy: user.id,
          })
          .onConflictDoNothing()
          .execute();
      }

      // A warehouse to hold stock and a draft site to build, as setup
      // makes for the first store (see store-provisioning.ts).
      await insertDefaultWarehouse(tx, { companyId, storeId: store.id });
      await insertDraftStorefrontOverride(
        tx,
        { companyId, storeId: store.id },
        // A store for services starts on the booking theme.
        { takesBookings: !!payload.takesBookings },
      );

      if (domain) {
        await tx
          .insert(storeDomains)
          .values({ storeId: store.id, domain, isPrimary: true })
          .execute();
      }

      // A store for services: the company-wide flag (any store takes
      // bookings) follows, for what still reads it.
      if (payload.takesBookings) {
        await tx
          .update(companySubscriptions)
          .set({ bookingsEnabled: true, updatedAt: new Date() })
          .where(eq(companySubscriptions.companyId, companyId))
          .execute();
      }

      // Give this store its own invoice numbering sequence — without this,
      // every store in the company falls back to sharing the single global
      // (storeId: null) series seeded at company signup, so a second store's
      // first invoice would continue the first store's sequence instead of
      // starting its own. The allocation query in InvoiceService already
      // prefers a store-specific series over the global one when both
      // exist. Its prefix carries a store code (INV-LAG-000001), since
      // invoice numbers must be unique across the company.
      await tx
        .insert(invoiceSeries)
        .values({
          companyId,
          storeId: store.id,
          year: null,
          name: 'Default',
          prefix: await storeInvoicePrefix(tx, companyId, store.name),
          nextNumber: 1,
        })
        .onConflictDoNothing()
        .execute();

      // Same reasoning as invoiceSeries above, for order and quote numbers.
      await tx
        .insert(orderSeries)
        .values({
          companyId,
          storeId: store.id,
          name: 'Default',
          prefix: 'ORD-',
          nextNumber: 1,
        })
        .onConflictDoNothing()
        .execute();

      await tx
        .insert(quoteSeries)
        .values({
          companyId,
          storeId: store.id,
          name: 'Default',
          prefix: 'QT-',
          nextNumber: 1,
        })
        .onConflictDoNothing()
        .execute();

      // ✅ upload if base64 provided
      if (payload.base64Image) {
        const fileName = `${store.id}-cover-${Date.now()}.jpg`;

        // Uses the SAME upload helper you already use in product create
        const url = await this.aws.uploadImageToS3(
          companyId,
          fileName,
          payload.base64Image,
        );

        const [updated] = await tx
          .update(stores)
          .set({
            imageUrl: url,
            imageAltText: payload.imageAltText ?? `${store.name} cover image`,
            updatedAt: new Date(),
          })
          .where(and(eq(stores.companyId, companyId), eq(stores.id, store.id)))
          .returning()
          .execute();

        return updated ?? store;
      }

      return store;
    });

    await this.cache.bumpCompanyVersion(companyId);

    // So the new domain passes CORS here now, not at the next refresh.
    void refreshStoreDomainHosts(this.db).catch(() => undefined);

    if (user && ip) {
      await this.auditService.logAction({
        action: 'create',
        entity: 'store',
        entityId: created.id,
        userId: user.id,
        ipAddress: ip,
        details: 'Created store',
        changes: {
          companyId,
          storeId: created.id,
          name: created.name,
          slug: created.slug,
          imageUrl: created.imageUrl ?? null,
          domain: domain || null,
        },
      });
    }

    return created;
  }

  async getStoresByCompany(companyId: string) {
    // 1) Fetch stores
    const storeRows = await this.db
      .select()
      .from(stores)
      .where(eq(stores.companyId, companyId))
      .execute();

    if (storeRows.length === 0) return [];

    const storeIds = storeRows.map((s) => s.id);

    // 2) Fetch ONLY needed domain fields
    const domainsRows = await this.db
      .select({
        storeId: storeDomains.storeId,
        domain: storeDomains.domain,
        isPrimary: storeDomains.isPrimary,
      })
      .from(storeDomains)
      .where(
        and(
          inArray(storeDomains.storeId, storeIds),
          isNull(storeDomains.deletedAt),
        ),
      )
      .execute();

    // 3) Group domains by storeId
    const domainsByStore: Record<string, { primary?: string; all: string[] }> =
      {};

    for (const d of domainsRows) {
      if (!domainsByStore[d.storeId]) {
        domainsByStore[d.storeId] = { all: [] };
      }

      domainsByStore[d.storeId].all.push(d.domain);

      if (d.isPrimary) {
        domainsByStore[d.storeId].primary = d.domain;
      }
    }

    // 4) Attach minimal domain info
    return storeRows.map((s) => ({
      ...s,
      primaryDomain: domainsByStore[s.id]?.primary ?? null,
      domains: domainsByStore[s.id]?.all ?? [],
    }));
  }

  async getStoreById(companyId: string, storeId: string) {
    const cacheKey = ['stores', storeId];

    return this.cache.getOrSetVersioned(companyId, cacheKey, async () => {
      const store = await this.db.query.stores.findFirst({
        where: and(eq(stores.companyId, companyId), eq(stores.id, storeId)),
      });

      if (!store) {
        throw new NotFoundException('Store not found');
      }

      return store;
    });
  }

  async updateStore(
    companyId: string,
    storeId: string,
    payload: UpdateStoreInput,
    user?: User,
    ip?: string,
  ) {
    const existing = await this.findStoreByIdOrThrow(companyId, storeId);

    assertStoreCurrencyUnchanged(
      existing.defaultCurrency,
      payload.defaultCurrency,
    );

    if (payload.slug && payload.slug !== existing.slug) {
      await this.ensureSlugUniqueForCompany(companyId, payload.slug, storeId);
    }

    const updated = await this.db.transaction(async (tx) => {
      // 1) If base64 image exists, upload first and set the url
      let uploadedUrl: string | null | undefined = undefined;

      if (payload.base64Image) {
        const fileName = `${storeId}-cover-${Date.now()}.jpg`;

        uploadedUrl = await this.aws.uploadImageToS3(
          companyId,
          fileName,
          payload.base64Image,
        );
      }

      // 2) handle removeImage (optional)
      const nextImageUrl =
        payload.removeImage === true
          ? null
          : uploadedUrl !== undefined
            ? uploadedUrl
            : (existing.imageUrl ?? null);

      const nextAlt =
        payload.removeImage === true
          ? null
          : payload.imageAltText !== undefined
            ? payload.imageAltText
            : ((existing as any).imageAltText ?? null);

      const [row] = await tx
        .update(stores)
        .set({
          name: payload.name ?? existing.name,
          slug: payload.slug ?? existing.slug,
          storeEmail: payload.storeEmail ?? existing.storeEmail,
          defaultLocale: payload.defaultLocale ?? existing.defaultLocale,
          isActive:
            payload.isActive === undefined
              ? existing.isActive
              : payload.isActive,
          supportedCurrencies:
            payload.supportedCurrencies ?? existing.supportedCurrencies,

          // ✅ NEW fields
          imageUrl: nextImageUrl,
          // remove this line if you don't have imageAltText column
          imageAltText: nextAlt,

          // remove if you don't have updatedAt
          updatedAt: new Date(),
        })
        .where(and(eq(stores.companyId, companyId), eq(stores.id, storeId)))
        .returning()
        .execute();

      if (!row) throw new NotFoundException('Store not found');
      return row;
    });

    await this.cache.bumpCompanyVersion(companyId);

    if (user && ip) {
      await this.auditService.logAction({
        action: 'update',
        entity: 'store',
        entityId: updated.id,
        userId: user.id,
        ipAddress: ip,
        details: 'Updated store',
        changes: {
          companyId,
          storeId: updated.id,
          before: {
            name: existing.name,
            slug: existing.slug,
            defaultCurrency: existing.defaultCurrency,
            defaultLocale: existing.defaultLocale,
            isActive: existing.isActive,
            imageUrl: existing.imageUrl ?? null,
            imageAltText: (existing as any).imageAltText ?? null,
            storeEmail: existing.storeEmail ?? null,
          },
          after: {
            name: updated.name,
            slug: updated.slug,
            defaultCurrency: updated.defaultCurrency,
            defaultLocale: updated.defaultLocale,
            isActive: updated.isActive,
            imageUrl: updated.imageUrl ?? null,
            imageAltText: (updated as any).imageAltText ?? null,
            storeEmail: updated.storeEmail ?? null,
          },
        },
      });
    }

    return updated;
  }

  async deleteStore(
    companyId: string,
    storeId: string,
    user?: User,
    ip?: string,
  ) {
    const existing = await this.findStoreByIdOrThrow(companyId, storeId);

    const [deleted] = await this.db
      .delete(stores)
      .where(and(eq(stores.companyId, companyId), eq(stores.id, storeId)))
      .returning()
      .execute();

    if (!deleted) {
      throw new NotFoundException('Store not found');
    }

    await this.cache.bumpCompanyVersion(companyId);

    if (user && ip) {
      await this.auditService.logAction({
        action: 'delete',
        entity: 'store',
        entityId: storeId,
        userId: user.id,
        ipAddress: ip,
        details: 'Deleted store',
        changes: {
          companyId,
          storeId,
          name: existing.name,
          slug: existing.slug,
        },
      });
    }

    return { success: true };
  }

  // --------------------------------------------------------------------------
  // Store domains (custom domain mapping)
  // --------------------------------------------------------------------------

  async getStoreDomains(companyId: string, storeId: string) {
    // Ensure store exists & belongs to company
    await this.findStoreByIdOrThrow(companyId, storeId);

    return this.cache.getOrSetVersioned(
      companyId,
      ['store', storeId, 'domains'],
      async () => {
        return this.db
          .select()
          .from(storeDomains)
          .where(eq(storeDomains.storeId, storeId))
          .execute();
      },
    );
  }

  /**
   * Lightweight "View store" URL for a "home screen" style surface — just
   * the resolved public URL, not the full domains list. Reuses the same
   * versioned cache entry as getStoreDomains (bumped on any domain write
   * via updateStoreDomains), so there's no separate invalidation to wire.
   * Returns null when the store has no domain configured yet — there is
   * no fallback subdomain scheme to build a URL from.
   */
  async getPrimaryStoreUrl(
    companyId: string,
    storeId: string,
  ): Promise<{ url: string | null }> {
    const domains = await this.getStoreDomains(companyId, storeId);

    const primary = domains.find((d: any) => d.isPrimary) ?? domains[0] ?? null;

    if (!primary) return { url: null };

    const host = primary.domain as string;
    const url = /^https?:\/\//i.test(host) ? host : `https://${host}`;
    return { url };
  }

  /**
   * Replace all domains for a store with the given list.
   * This is similar in spirit to `updateCompanyRolePermissions`:
   * wipe current rows, insert new set, log, bump version.
   */
  async updateStoreDomains(
    companyId: string,
    storeId: string,
    domains: Array<{
      domain: string;
      isPrimary?: boolean;
    }>,
    user?: User,
    ip?: string,
  ) {
    await this.findStoreByIdOrThrow(companyId, storeId);

    // 1) Normalize + remove empties
    const normalized = (domains ?? [])
      .map((d) => ({
        domain: this.normalizeHost(d.domain), // ✅ reuse your normalizeHost
        isPrimary: !!d.isPrimary,
      }))
      .filter((d) => !!d.domain);

    // 2) Ensure at most one primary
    const primaryCount = normalized.filter((d) => d.isPrimary).length;
    if (primaryCount > 1) {
      throw new BadRequestException(
        'Only one primary domain is allowed per store.',
      );
    }

    // 3) Deduplicate domains in payload (prevents unique constraint during insert)
    const seen = new Set<string>();
    const deduped: { domain: string; isPrimary: boolean }[] = [];
    for (const d of normalized) {
      if (!seen.has(d.domain)) {
        seen.add(d.domain);
        deduped.push(d);
      } else {
        // If same domain appears twice and one is primary, keep primary
        const idx = deduped.findIndex((x) => x.domain === d.domain);
        if (idx >= 0 && d.isPrimary) deduped[idx].isPrimary = true;
      }
    }

    // 4) If no domains after normalization, just clear
    if (deduped.length === 0) {
      await this.db
        .delete(storeDomains)
        .where(eq(storeDomains.storeId, storeId))
        .execute();
      await this.cache.bumpCompanyVersion(companyId);
      return [];
    }

    // 5) Ensure there is a primary (optional but recommended)
    if (!deduped.some((d) => d.isPrimary)) {
      // default first domain to primary
      deduped[0].isPrimary = true;
    }

    const domainList = deduped.map((d) => d.domain);

    // Reserved SalesCenta addresses can't be added. Ones a store already
    // has (from before the list existed) stay put.
    const current = await this.db
      .select({ domain: storeDomains.domain })
      .from(storeDomains)
      .where(
        and(eq(storeDomains.storeId, storeId), isNull(storeDomains.deletedAt)),
      )
      .execute();
    const currentSet = new Set(current.map((d) => d.domain));
    const reserved = await this.reservedFor(
      companyId,
      domainList.filter((d) => !currentSet.has(d)),
    );
    if (reserved.length) {
      throw new BadRequestException(reservedDomainMessage(reserved));
    }

    // 6) Check conflicts with OTHER stores in same company
    const conflicts = await this.db
      .select({
        domain: storeDomains.domain,
        storeId: storeDomains.storeId,
      })
      .from(storeDomains)
      .innerJoin(stores, eq(stores.id, storeDomains.storeId))
      .where(
        and(
          inArray(storeDomains.domain, domainList),
          eq(stores.companyId, companyId),
          ne(storeDomains.storeId, storeId), // ✅ other stores only
          isNull(storeDomains.deletedAt),
        ),
      )
      .execute();

    if (conflicts.length > 0) {
      const conflictList = conflicts
        .map((d) => `${d.domain} (store ID: ${d.storeId})`)
        .join(', ');
      throw new BadRequestException(
        `The following domains are already in use by other stores: ${conflictList}`,
      );
    }

    // 7) Transaction: clear + insert
    const inserted = await this.db.transaction(async (tx) => {
      await tx
        .delete(storeDomains)
        .where(eq(storeDomains.storeId, storeId))
        .execute();

      return tx
        .insert(storeDomains)
        .values(
          deduped.map((d) => ({
            storeId,
            domain: d.domain,
            isPrimary: d.isPrimary,
          })),
        )
        .returning()
        .execute();
    });

    await this.cache.bumpCompanyVersion(companyId);

    // So the new domain passes CORS here now, not at the next refresh.
    void refreshStoreDomainHosts(this.db).catch(() => undefined);

    // Optional: also bump a global cache version if you're caching host->store globally
    // await this.cache.bumpVersion?.('global'); // depending on your CacheService API

    if (user && ip) {
      await this.auditService.logAction({
        action: 'update',
        entity: 'store_domains',
        entityId: storeId,
        userId: user.id,
        ipAddress: ip,
        details: 'Updated store domains',
        changes: {
          companyId,
          storeId,
          domains: deduped,
        },
      });
    }

    return inserted;
  }

  // --------------------------------------------------------------------------
  // Summary (stores + domains) – similar to getCompanyPermissionsSummary
  // --------------------------------------------------------------------------

  async getCompanyStoresSummary(companyId: string) {
    return this.cache.getOrSetVersioned(
      companyId,
      ['stores-summary'],
      async () => {
        const companyRow = await this.db.query.companies.findFirst({
          where: eq(companies.id, companyId),
        });

        if (!companyRow) {
          throw new NotFoundException('Company not found');
        }

        const storeRows = await this.db
          .select()
          .from(stores)
          .where(eq(stores.companyId, companyId))
          .execute();

        const domainsRows = await this.db.select().from(storeDomains).execute();

        // Group domains by storeId
        const domainsByStore: Record<string, typeof domainsRows> = {};
        for (const d of domainsRows) {
          if (!domainsByStore[d.storeId]) domainsByStore[d.storeId] = [];
          domainsByStore[d.storeId].push(d);
        }

        return {
          company: {
            id: companyRow.id,
            name: companyRow.name,
            slug: companyRow.slug,
          },
          stores: storeRows.map((s) => ({
            ...s,
            domains: domainsByStore[s.id] ?? [],
          })),
        };
      },
    );
  }

  normalizeHost(hostRaw: string): string {
    if (!hostRaw) return '';

    const host = String(hostRaw)
      .toLowerCase()
      .trim()
      .replace(/^https?:\/\//, '')
      .split('/')[0]
      .split(':')[0];

    const noDot = host.endsWith('.') ? host.slice(0, -1) : host;

    return noDot.startsWith('www.') ? noDot.slice(4) : noDot;
  }

  async resolveStoreByHost(hostRaw: string) {
    const host = this.normalizeHost(hostRaw);
    if (!host) return null;

    const isLocalhost = host === 'localhost' || host.endsWith('.localhost');

    // 🚫 Never allow localhost in production
    if (process.env.NODE_ENV === 'production' && isLocalhost) {
      throw new BadRequestException('localhost is not allowed in production');
    }

    // ✅ Dev localhost: DO NOT CACHE (prevents wrong storeId leaking via cache)
    if (process.env.NODE_ENV !== 'production' && isLocalhost) {
      const [row] = await this.db
        .select({
          storeId: storeDomains.storeId,
          domain: storeDomains.domain,
          isPrimary: storeDomains.isPrimary,
          companyId: stores.companyId,
          showsSamples: stores.showsSamples,
        })
        .from(storeDomains)
        .innerJoin(stores, eq(stores.id, storeDomains.storeId))
        .where(
          and(
            eq(storeDomains.domain, host),
            isNull(storeDomains.deletedAt),
            eq(stores.isActive, true),
          ),
        )
        .limit(1)
        .execute();

      return row ?? null;
    }

    // ✅ Production + normal domains: cached
    const cacheKey = ['store-domain', 'host', host, 'v2'];

    return this.cache.getOrSetVersioned(
      'global',
      cacheKey,
      async () => {
        const [row] = await this.db
          .select({
            storeId: storeDomains.storeId,
            domain: storeDomains.domain,
            isPrimary: storeDomains.isPrimary,
            companyId: stores.companyId,
            showsSamples: stores.showsSamples,
          })
          .from(storeDomains)
          .innerJoin(stores, eq(stores.id, storeDomains.storeId))
          .where(
            and(
              eq(storeDomains.domain, host),
              isNull(storeDomains.deletedAt),
              eq(stores.isActive, true),
            ),
          )
          .limit(1)
          .execute();

        return row ?? null;
      },
      { ttlSeconds: 60 },
    );
  }

  // ── Bookings, per store ────────────────────────────────────────────

  /** Appointments still to come at this store, which turning off would hide. */
  private async countUpcomingAppointments(companyId: string, storeId: string) {
    const [row] = await this.db
      .select({ count: sql<number>`count(*)::int` })
      .from(appointments)
      .where(
        and(
          eq(appointments.companyId, companyId),
          eq(appointments.storeId, storeId),
          inArray(appointments.status, ['pending', 'confirmed']),
          gt(appointments.startAt, new Date()),
        ),
      )
      .execute();
    return row?.count ?? 0;
  }

  /** Whether this store takes bookings, shaped for a settings switch. */
  async getBookingsSwitch(companyId: string, storeId: string) {
    // Fresh rather than cached: a cached row from before this column
    // existed would read as off.
    const [store] = await this.db
      .select({ bookingsEnabled: stores.bookingsEnabled })
      .from(stores)
      .where(and(eq(stores.companyId, companyId), eq(stores.id, storeId)))
      .limit(1)
      .execute();
    if (!store) throw new NotFoundException('Store not found');
    const enabled = store.bookingsEnabled === true;
    const inUseCount = enabled
      ? await this.countUpcomingAppointments(companyId, storeId)
      : 0;

    return {
      enabled,
      inUseCount,
      canDisable: inUseCount === 0,
      inUseReason: inUseCount > 0 ? bookingsInUseReason(inUseCount) : null,
    };
  }

  /**
   * Turn bookings on or off for one store. Off is refused while customers
   * have appointments still to come there. Services and past appointments
   * are kept either way. The company-wide copy follows as "any store takes
   * bookings"; the setup checklist and nav read the stores themselves
   * (CompanySettingsService.takesBookings) and use the copy only before a
   * company has a store.
   */
  async setBookingsEnabled(
    companyId: string,
    storeId: string,
    enabled: boolean,
  ) {
    await this.getStoreById(companyId, storeId);

    if (!enabled) {
      const upcoming = await this.countUpcomingAppointments(companyId, storeId);
      if (upcoming > 0) {
        throw new ConflictException(bookingsInUseReason(upcoming));
      }
    }

    // The store and the company copy change together or not at all: a
    // store switched off with the copy left on kept the setup checklist
    // asking for services.
    await this.db.transaction(async (tx) => {
      // One switch at a time per company. A second toggle waits here for
      // the first to commit, so its recount below sees the first's store
      // change rather than racing it.
      await tx
        .select({ id: companySubscriptions.id })
        .from(companySubscriptions)
        .where(eq(companySubscriptions.companyId, companyId))
        .for('update')
        .execute();

      await tx
        .update(stores)
        .set({ bookingsEnabled: enabled, updatedAt: new Date() })
        .where(and(eq(stores.companyId, companyId), eq(stores.id, storeId)))
        .execute();

      await tx
        .update(companySubscriptions)
        .set({
          bookingsEnabled: sql`exists (
            select 1 from ${stores}
            where ${stores.companyId} = ${companyId}
              and ${stores.bookingsEnabled}
              and ${stores.deletedAt} is null
          )`,
          updatedAt: new Date(),
        })
        .where(eq(companySubscriptions.companyId, companyId))
        .execute();
    });

    await this.cache.bumpCompanyVersion(companyId);
    return { storeId, bookingsEnabled: enabled };
  }

  /**
   * Whether staff at this store may fulfil orders straight away rather
   * than through dispatch. Only Enterprise accounts use dispatch; the
   * admin shows the switch to them alone.
   */
  async getDirectFulfilmentSwitch(companyId: string, storeId: string) {
    const [store] = await this.db
      .select({ enabled: stores.directFulfilmentEnabled })
      .from(stores)
      .where(and(eq(stores.companyId, companyId), eq(stores.id, storeId)))
      .limit(1)
      .execute();
    if (!store) throw new NotFoundException('Store not found');
    return { storeId, enabled: store.enabled === true };
  }

  async setDirectFulfilmentEnabled(
    companyId: string,
    storeId: string,
    enabled: boolean,
  ) {
    await this.getStoreById(companyId, storeId);
    await this.db
      .update(stores)
      .set({ directFulfilmentEnabled: enabled, updatedAt: new Date() })
      .where(and(eq(stores.companyId, companyId), eq(stores.id, storeId)))
      .execute();
    await this.cache.bumpCompanyVersion(companyId);
    return { storeId, enabled };
  }

  /**
   * How riders at this store confirm a delivery: 'tap', 'photo' or
   * 'code' (docs/deliveries/plan.md). Read when a delivery goes out and
   * when it's delivered, so a change applies to the next step.
   */
  async getDeliveryProof(companyId: string, storeId: string) {
    const [store] = await this.db
      .select({ mode: stores.deliveryProof })
      .from(stores)
      .where(and(eq(stores.companyId, companyId), eq(stores.id, storeId)))
      .limit(1)
      .execute();
    if (!store) throw new NotFoundException('Store not found');
    return { storeId, mode: store.mode ?? 'tap' };
  }

  async setDeliveryProof(
    companyId: string,
    storeId: string,
    mode: 'tap' | 'photo' | 'code',
  ) {
    await this.getStoreById(companyId, storeId);
    await this.db
      .update(stores)
      .set({ deliveryProof: mode, updatedAt: new Date() })
      .where(and(eq(stores.companyId, companyId), eq(stores.id, storeId)))
      .execute();
    await this.cache.bumpCompanyVersion(companyId);
    return { storeId, mode };
  }
}

function bookingsInUseReason(count: number) {
  return `${count} upcoming appointment${count === 1 ? '' : 's'} at this store. Cancel or complete ${count === 1 ? 'it' : 'them'} before turning bookings off.`;
}
