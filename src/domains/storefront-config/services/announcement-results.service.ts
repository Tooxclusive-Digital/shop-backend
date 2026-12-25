import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, eq, gte, inArray, lt, sql } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  discountCodeRedemptions,
  storefrontEvents,
  storefrontOverrides,
  stores,
} from 'src/infrastructure/drizzle/schema';
import { eventsByPeople } from 'src/domains/analytics/lib/people-only';
import {
  ANNOUNCEMENT_EVENTS,
  AnnouncementsSchema,
  type Announcement,
} from '../schema/announcements.schema';

export type AnnouncementResult = {
  id: string;
  views: number;
  clicks: number;
  copies: number;
  /** Orders that used the announcement's code while it ran. */
  codeUses: number | null;
};

type EventCount = { id: string | null; event: string; n: number };

/**
 * How each announcement did, for the customiser's list: views, button
 * clicks and code copies from the storefront's own events, and orders that
 * used its discount code while it ran (confirmed redemptions only; a code
 * held in a cart that never paid isn't a use).
 */
@Injectable()
export class AnnouncementResultsService {
  constructor(@Inject(DRIZZLE) private readonly db: db) {}

  async results(
    companyId: string,
    storeId: string,
    now = new Date(),
  ): Promise<AnnouncementResult[]> {
    const store = await this.db.query.stores.findFirst({
      where: and(eq(stores.id, storeId), eq(stores.companyId, companyId)),
      columns: { id: true },
    });
    if (!store) throw new NotFoundException('Store not found');

    const list = await this.announcements(companyId, storeId);
    if (!list.length) return [];
    const ids = list.map((a) => a.id);

    const idExpr = sql<string>`${storefrontEvents.meta} ->> 'announcementId'`;
    const counts = (await this.db
      .select({
        id: idExpr,
        event: storefrontEvents.event,
        n: sql<number>`count(*)::int`,
      })
      .from(storefrontEvents)
      .where(
        and(
          eq(storefrontEvents.companyId, companyId),
          eq(storefrontEvents.storeId, storeId),
          inArray(storefrontEvents.event, Object.values(ANNOUNCEMENT_EVENTS)),
          inArray(idExpr, ids),
          eventsByPeople(),
        ),
      )
      .groupBy(idExpr, storefrontEvents.event)
      .execute()) as EventCount[];

    const codeUses = await Promise.all(
      list.map((a) =>
        a.discountCode ? this.codeUses(companyId, a, now) : null,
      ),
    );

    return list.map((a, i) => ({
      id: a.id,
      ...tally(counts, a.id),
      codeUses: codeUses[i],
    }));
  }

  /** The draft's list: what the customiser shows. */
  private async announcements(
    companyId: string,
    storeId: string,
  ): Promise<Announcement[]> {
    const rows = await this.db
      .select({
        status: storefrontOverrides.status,
        ui: storefrontOverrides.ui,
      })
      .from(storefrontOverrides)
      .where(
        and(
          eq(storefrontOverrides.companyId, companyId),
          eq(storefrontOverrides.storeId, storeId),
        ),
      )
      .execute();
    const row =
      rows.find((r) => r.status === 'draft') ??
      rows.find((r) => r.status === 'published');
    const parsed = AnnouncementsSchema.safeParse(
      (row?.ui as { announcements?: unknown } | null)?.announcements ?? [],
    );
    return parsed.success ? parsed.data : [];
  }

  private async codeUses(
    companyId: string,
    a: Announcement,
    now: Date,
  ): Promise<number> {
    const { from, to } = runWindow(a, now);
    const [row] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(discountCodeRedemptions)
      .where(
        and(
          eq(discountCodeRedemptions.companyId, companyId),
          eq(discountCodeRedemptions.discountCodeId, a.discountCode!.id),
          eq(discountCodeRedemptions.status, 'confirmed'),
          gte(discountCodeRedemptions.redeemedAt, from),
          lt(discountCodeRedemptions.redeemedAt, to),
        ),
      )
      .execute();
    return Number(row?.n ?? 0);
  }
}

export function tally(counts: EventCount[], id: string) {
  const n = (event: string) =>
    counts
      .filter((c) => c.id === id && c.event === event)
      .reduce((sum, c) => sum + Number(c.n), 0);
  return {
    views: n(ANNOUNCEMENT_EVENTS.view),
    clicks: n(ANNOUNCEMENT_EVENTS.click),
    copies: n(ANNOUNCEMENT_EVENTS.copy),
  };
}

/** From its start (or when it was made) to its end, or now if sooner. */
export function runWindow(a: Announcement, now: Date) {
  const from = new Date(a.startsAt ?? a.createdAt);
  const end = a.endsAt ? new Date(a.endsAt) : now;
  return { from, to: end < now ? end : now };
}
