import { Inject, Injectable } from '@nestjs/common';
import { and, eq, gte, inArray, lt } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  appointments,
  bookingDateOverrides,
  bookingResources,
  bookingResourceServices,
  bookingWeeklyHours,
  customers,
  payments,
  services,
} from 'src/infrastructure/drizzle/schema';
import { ServicesService } from 'src/domains/booking/services/services.service';
import { ServiceAddonsService } from 'src/domains/booking/services/service-addons.service';
import { ServiceCategoriesService } from 'src/domains/booking/services/service-categories.service';
import { BookingProfileService } from 'src/domains/booking/services/booking-profile.service';

type Row = Record<string, unknown>;
type Range = { from: Date; to: Date };
export type BookingsScope = { companyId: string; storeId: string };
/** The tools service's date presets (today, 7d, last_month and the rest). */
export type PresetRange = (preset?: string) => Range;

/** The assistant's bookings tools, by name, with their pages' permissions. */
export const BOOKING_TOOL_PERMISSIONS: Record<string, string> = {
  get_appointments: 'bookings.appointments.read',
  get_booking_summary: 'bookings.appointments.read',
  get_services: 'bookings.services.read',
  get_booking_team: 'bookings.resources.read',
};
export const BOOKING_TOOLS = new Set(Object.keys(BOOKING_TOOL_PERMISSIONS));

const LIMIT_DEFAULT = 10;
const LIMIT_MAX = 30;
const WEEKDAYS = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
];
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
// Bookings that happened or will: what a period's figures count.
const BOOKED = new Set(['pending', 'confirmed', 'completed']);

/** Minor units (pence, kobo: services and appointments keep true ones). */
const fromMinor = (v: unknown) =>
  v === null || v === undefined ? null : Math.round(Number(v)) / 100;
const limitOf = (v: unknown) =>
  typeof v === 'number' && v > 0
    ? Math.min(Math.floor(v), LIMIT_MAX)
    : LIMIT_DEFAULT;
const hhmm = (t: unknown) => (typeof t === 'string' ? t.slice(0, 5) : null);
const pct = (part: number, whole: number) =>
  whole > 0 ? Math.round((part / whole) * 1000) / 10 : null;
const contains = (name: unknown, wanted: string) =>
  typeof name === 'string' && name.toLowerCase().includes(wanted);
const startOfDay = (d: Date) =>
  new Date(d.getFullYear(), d.getMonth(), d.getDate());
const plusDays = (d: Date, n: number) => new Date(d.getTime() + n * 86_400_000);

/**
 * A booking period: a day range given as from/to, the Schedule's own
 * windows (tomorrow, the next 7 or 30 days, this or next month), or one of
 * the tools service's presets (today, 7d, last_month…).
 */
export function bookingPeriod(
  args: Row,
  presets: PresetRange,
  fallback = 'next_7_days',
  now = new Date(),
): Range & { label: string } {
  const from = typeof args.from === 'string' ? args.from : '';
  const to = typeof args.to === 'string' ? args.to : '';
  if (DATE_RE.test(from) && DATE_RE.test(to)) {
    const [fy, fm, fd] = from.split('-').map(Number);
    const [ty, tm, td] = to.split('-').map(Number);
    return {
      from: new Date(fy, fm - 1, fd),
      to: new Date(ty, tm - 1, td + 1),
      label: `${from} to ${to}`,
    };
  }
  const today = startOfDay(now);
  const own: Record<string, () => Range> = {
    today: () => ({ from: today, to: plusDays(today, 1) }),
    tomorrow: () => ({ from: plusDays(today, 1), to: plusDays(today, 2) }),
    next_7_days: () => ({ from: now, to: plusDays(today, 8) }),
    next_30_days: () => ({ from: now, to: plusDays(today, 31) }),
    past_7_days: () => ({ from: plusDays(today, -7), to: now }),
    past_30_days: () => ({ from: plusDays(today, -30), to: now }),
    this_month: () => ({
      from: new Date(now.getFullYear(), now.getMonth(), 1),
      to: new Date(now.getFullYear(), now.getMonth() + 1, 1),
    }),
    next_month: () => ({
      from: new Date(now.getFullYear(), now.getMonth() + 1, 1),
      to: new Date(now.getFullYear(), now.getMonth() + 2, 1),
    }),
    last_month: () => ({
      from: new Date(now.getFullYear(), now.getMonth() - 1, 1),
      to: new Date(now.getFullYear(), now.getMonth(), 1),
    }),
  };
  const key = typeof args.range === 'string' ? args.range : fallback;
  if (own[key]) return { ...own[key](), label: key };
  if (
    ['yesterday', '7d', '30d', '90d', '365d', 'last_week', '12m'].includes(key)
  ) {
    return { ...presets(key), label: key };
  }
  return { ...own[fallback](), label: fallback };
}

/**
 * What a store that takes bookings looks like to the AI Assistant, as its
 * Bookings pages show it: the services, the team and their hours, the
 * Schedule, and how bookings are doing. Read-only.
 */
@Injectable()
export class AssistantBookingsService {
  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly services: ServicesService,
    private readonly addons: ServiceAddonsService,
    private readonly categories: ServiceCategoriesService,
    private readonly profile: BookingProfileService,
  ) {}

  /** Whether the store takes bookings: the tools are offered only then. */
  takesBookings(scope: BookingsScope) {
    return this.services.storeTakesBookings(scope.companyId, scope.storeId);
  }

  async run(
    name: string,
    args: Row,
    scope: BookingsScope,
    presets: PresetRange,
  ) {
    if (!(await this.takesBookings(scope))) {
      return { bookings: false, note: "This store doesn't take bookings." };
    }
    switch (name) {
      case 'get_services':
        return this.getServices(scope);
      case 'get_booking_team':
        return this.getTeam(scope);
      case 'get_appointments':
        return this.getAppointments(args, scope, presets);
      case 'get_booking_summary':
        return this.getSummary(args, scope, presets);
      default:
        return { error: `Unknown tool: ${name}` };
    }
  }

  // ── Services ────────────────────────────────────────────────────────

  /** Every service, as the Services page lists it, with who does each. */
  private async getServices(scope: BookingsScope) {
    const { companyId, storeId } = scope;
    const [rows, cats, extras, staff] = await Promise.all([
      this.services.list(companyId, storeId),
      this.categories.list(companyId, storeId),
      this.addons.list(companyId, storeId, { activeOnly: true }),
      this.staffByService(scope),
    ]);
    const categoryOf = new Map(cats.map((c) => [c.id, c.name]));
    return {
      total: rows.length,
      active: rows.filter((s) => s.isActive).length,
      bookableOnline: rows.filter((s) => s.isActive && s.isBookableOnline)
        .length,
      currency: rows[0]?.currency ?? null,
      services: rows.map((s) => {
        const price = fromMinor(s.priceMinor);
        const deposit = Number(s.depositPercent ?? 0);
        return {
          name: s.name,
          category: (s.categoryId && categoryOf.get(s.categoryId)) || null,
          pricing: s.pricingType,
          price,
          ...(s.priceSuffix ? { priceSuffix: s.priceSuffix } : {}),
          depositPercent: deposit || 0,
          deposit:
            deposit > 0 && price !== null
              ? Math.round(price * deposit) / 100
              : null,
          minutes: s.durationMinutes,
          ...(s.maxPartySize > 1 ? { groupsOfUpTo: s.maxPartySize } : {}),
          active: s.isActive,
          bookableOnline: s.isBookableOnline,
          doneBy: staff.get(s.id) ?? [],
        };
      }),
      addOns: extras.map((a) => ({
        name: a.name,
        price: fromMinor(a.priceMinor),
      })),
      link: '/bookings/services',
    };
  }

  /** Staff names by service id. */
  private async staffByService(scope: BookingsScope) {
    const rows = await this.db
      .select({
        serviceId: bookingResourceServices.serviceId,
        name: bookingResources.name,
      })
      .from(bookingResourceServices)
      .innerJoin(
        bookingResources,
        eq(bookingResources.id, bookingResourceServices.resourceId),
      )
      .where(
        and(
          eq(bookingResources.companyId, scope.companyId),
          eq(bookingResources.storeId, scope.storeId),
          eq(bookingResources.isActive, true),
        ),
      )
      .execute();
    const byService = new Map<string, string[]>();
    for (const r of rows) {
      byService.set(r.serviceId, [
        ...(byService.get(r.serviceId) ?? []),
        r.name,
      ]);
    }
    return byService;
  }

  // ── The team ────────────────────────────────────────────────────────

  /**
   * Who takes bookings: the services each does, their weekly hours, and
   * their days off or changed hours in the next 30 days.
   */
  private async getTeam(scope: BookingsScope) {
    const resources = await this.db
      .select()
      .from(bookingResources)
      .where(
        and(
          eq(bookingResources.companyId, scope.companyId),
          eq(bookingResources.storeId, scope.storeId),
        ),
      )
      .execute();
    const ids = resources.map((r) => r.id);
    const today = new Date().toISOString().slice(0, 10);
    const until = plusDays(new Date(), 30).toISOString().slice(0, 10);
    const [does, hours, overrides] = ids.length
      ? await Promise.all([
          this.db
            .select({
              resourceId: bookingResourceServices.resourceId,
              name: services.name,
            })
            .from(bookingResourceServices)
            .innerJoin(
              services,
              eq(services.id, bookingResourceServices.serviceId),
            )
            .where(inArray(bookingResourceServices.resourceId, ids))
            .execute(),
          this.db
            .select()
            .from(bookingWeeklyHours)
            .where(
              and(
                inArray(bookingWeeklyHours.resourceId, ids),
                eq(bookingWeeklyHours.isActive, true),
              ),
            )
            .execute(),
          this.db
            .select()
            .from(bookingDateOverrides)
            .where(
              and(
                inArray(bookingDateOverrides.resourceId, ids),
                gte(bookingDateOverrides.date, today),
                lt(bookingDateOverrides.date, until),
              ),
            )
            .execute(),
        ])
      : [[], [], []];
    return {
      team: resources.map((r) => ({
        name: r.name,
        role: r.role,
        active: r.isActive,
        timezone: r.timezone,
        services: does.filter((d) => d.resourceId === r.id).map((d) => d.name),
        weeklyHours: [1, 2, 3, 4, 5, 6, 0].map((day) => {
          const slots = hours
            .filter((h) => h.resourceId === r.id && h.dayOfWeek === day)
            .map((h) => `${hhmm(h.startTime)} to ${hhmm(h.endTime)}`);
          return `${WEEKDAYS[day]}: ${slots.length ? slots.join(', ') : 'off'}`;
        }),
        next30Days: overrides
          .filter((o) => o.resourceId === r.id)
          .sort((a, b) => a.date.localeCompare(b.date))
          .map((o) => ({
            date: o.date,
            ...(o.isClosed
              ? { off: true }
              : { hours: `${hhmm(o.startTime)} to ${hhmm(o.endTime)}` }),
            ...(o.reason ? { reason: o.reason } : {}),
          })),
      })),
      link: '/bookings/schedule',
    };
  }

  // ── The Schedule ────────────────────────────────────────────────────

  /** The period's appointments, with every one's names, in one read. */
  private async load(scope: BookingsScope, period: Range) {
    const rows = await this.db
      .select({
        id: appointments.id,
        startAt: appointments.startAt,
        endAt: appointments.endAt,
        status: appointments.status,
        paymentStatus: appointments.paymentStatus,
        priceMinor: appointments.priceMinor,
        depositMinor: appointments.depositMinor,
        currency: appointments.currency,
        partySize: appointments.partySize,
        source: appointments.source,
        orderId: appointments.orderId,
        customerId: appointments.customerId,
        guestName: appointments.guestName,
        customerNote: appointments.customerNote,
        service: services.name,
        staff: bookingResources.name,
        customer: customers.displayName,
      })
      .from(appointments)
      .leftJoin(services, eq(services.id, appointments.serviceId))
      .leftJoin(
        bookingResources,
        eq(bookingResources.id, appointments.resourceId),
      )
      .leftJoin(customers, eq(customers.id, appointments.customerId))
      .where(
        and(
          eq(appointments.companyId, scope.companyId),
          eq(appointments.storeId, scope.storeId),
          gte(appointments.startAt, period.from),
          lt(appointments.startAt, period.to),
        ),
      )
      .orderBy(appointments.startAt)
      .execute();
    return rows;
  }

  /**
   * Bookings from the Schedule for a period, optionally for one service,
   * staff member or status: how many of each status, and the bookings
   * themselves (the first ones, by time).
   */
  private async getAppointments(
    args: Row,
    scope: BookingsScope,
    presets: PresetRange,
  ) {
    const period = bookingPeriod(args, presets);
    const service = String(args.service ?? '')
      .trim()
      .toLowerCase();
    const staff = String(args.staff ?? '')
      .trim()
      .toLowerCase();
    const status = typeof args.status === 'string' ? args.status : '';
    const rows = (await this.load(scope, period)).filter(
      (a) =>
        (!service || contains(a.service, service)) &&
        (!staff || contains(a.staff, staff)) &&
        (!status || a.status === status),
    );
    const byStatus: Record<string, number> = {};
    for (const a of rows) byStatus[a.status] = (byStatus[a.status] ?? 0) + 1;
    return {
      period: period.label,
      ...(service ? { service } : {}),
      ...(staff ? { staff } : {}),
      total: rows.length,
      byStatus,
      appointments: rows.slice(0, limitOf(args.limit)).map((a) => ({
        service: a.service,
        staff: a.staff,
        startAt: a.startAt,
        endAt: a.endAt,
        customer: a.customer ?? a.guestName ?? null,
        partySize: a.partySize,
        status: a.status,
        paid: a.paymentStatus === 'succeeded',
        price: fromMinor(a.priceMinor),
        currency: a.currency,
        note: a.customerNote ?? null,
      })),
      link: '/bookings/schedule',
    };
  }

  /**
   * How bookings did over a period: how many, by status; what they're
   * worth and what has been paid on them; which services and staff took
   * them; cancellations and no-shows; and the busiest days.
   */
  private async getSummary(
    args: Row,
    scope: BookingsScope,
    presets: PresetRange,
  ) {
    const period = bookingPeriod(args, presets, 'this_month');
    const service = String(args.service ?? '')
      .trim()
      .toLowerCase();
    const staff = String(args.staff ?? '')
      .trim()
      .toLowerCase();
    const [all, profile] = await Promise.all([
      this.load(scope, period),
      this.profile.getStorefrontProfile(scope.companyId, scope.storeId),
    ]);
    // One service or staff member's figures: "wig services", "Tolu".
    const rows = all.filter(
      (a) =>
        (!service || contains(a.service, service)) &&
        (!staff || contains(a.staff, staff)),
    );
    const timezone = profile.timezone || 'UTC';
    const booked = rows.filter((a) => BOOKED.has(a.status));
    const cancelled = rows.filter((a) => a.status === 'cancelled').length;
    const noShows = rows.filter((a) => a.status === 'no_show').length;
    const completed = rows.filter((a) => a.status === 'completed').length;

    // What's actually been paid: the payments on the bookings' orders.
    const orderIds = [
      ...new Set(rows.map((a) => a.orderId).filter(Boolean)),
    ] as string[];
    const paid = orderIds.length
      ? await this.db
          .select({
            orderId: payments.orderId,
            amountMinor: payments.amountMinor,
          })
          .from(payments)
          .where(
            and(
              eq(payments.companyId, scope.companyId),
              inArray(payments.orderId, orderIds),
              eq(payments.status, 'succeeded'),
            ),
          )
          .execute()
      : [];
    const collected = paid.reduce((t, p) => t + Number(p.amountMinor ?? 0), 0);

    const group = (key: 'service' | 'staff') => {
      const m = new Map<
        string,
        { bookings: number; value: number; cancelled: number; noShows: number }
      >();
      for (const a of rows) {
        const name = (a[key] as string | null) ?? 'Unknown';
        const g = m.get(name) ?? {
          bookings: 0,
          value: 0,
          cancelled: 0,
          noShows: 0,
        };
        if (BOOKED.has(a.status)) {
          g.bookings += 1;
          g.value += Number(a.priceMinor ?? 0);
        }
        if (a.status === 'cancelled') g.cancelled += 1;
        if (a.status === 'no_show') g.noShows += 1;
        m.set(name, g);
      }
      return [...m.entries()]
        .map(([name, g]) => ({ name, ...g, value: g.value / 100 }))
        .sort((x, y) => y.bookings - x.bookings || y.value - x.value)
        .slice(0, 15);
    };

    const weekday = new Intl.DateTimeFormat('en-GB', {
      weekday: 'long',
      timeZone: timezone,
    });
    const days = new Map<string, number>();
    for (const a of booked) {
      const d = weekday.format(new Date(a.startAt as unknown as string));
      days.set(d, (days.get(d) ?? 0) + 1);
    }

    const byStatus: Record<string, number> = {};
    for (const a of rows) byStatus[a.status] = (byStatus[a.status] ?? 0) + 1;
    const customersBooked = new Set(
      booked.map((a) => a.customerId ?? a.guestName).filter(Boolean),
    ).size;

    return {
      period: period.label,
      ...(service ? { service } : {}),
      ...(staff ? { staff } : {}),
      from: period.from.toISOString().slice(0, 10),
      to: new Date(period.to.getTime() - 1).toISOString().slice(0, 10),
      currency: rows[0]?.currency ?? null,
      bookings: booked.length,
      byStatus,
      completed,
      // Pending, confirmed and completed bookings at their booked prices.
      valueBooked:
        booked.reduce((t, a) => t + Number(a.priceMinor ?? 0), 0) / 100,
      // Deposits the bookings asked for, and what's been paid on them.
      depositsDue:
        booked.reduce((t, a) => t + Number(a.depositMinor ?? 0), 0) / 100,
      paid: collected / 100,
      cancelled,
      cancellationRate: pct(cancelled, rows.length),
      noShows,
      noShowRate: pct(noShows, completed + noShows),
      customers: customersBooked,
      byService: group('service'),
      byStaff: group('staff'),
      busiestDays: [...days.entries()]
        .sort((x, y) => y[1] - x[1])
        .map(([day, bookings]) => ({ day, bookings })),
      bookedOnline: rows.filter((a) => a.source === 'storefront').length,
      link: '/bookings/schedule',
    };
  }
}
