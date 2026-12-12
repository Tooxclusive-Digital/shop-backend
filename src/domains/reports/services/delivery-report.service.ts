import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { FAILED_REASONS } from 'src/domains/commerce/deliveries/delivery-rules';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import type { ReportData, ReportQuery } from '../report-data.types';
import { humanLabel } from '../report-labels';
import { safeZone } from '../report-zone';

// As the admin's Deliveries page names them (status-variants.ts).
const STATUS: Record<string, string> = {
  waiting: 'Being packed',
  ready: 'Ready',
  out: 'Out for delivery',
  delivered: 'Delivered',
  failed: "Couldn't deliver",
  cancelled: 'Cancelled',
};

// How a delivery was confirmed, as the delivery page says it.
const PROOF: Record<string, string> = {
  code: "Customer's code",
  fallback: 'Photo, no code',
  photo: 'Photo',
  tap: 'Marked delivered',
};

/** "45m", "1h 05m", "2d 3h": how long a delivery was on the road. */
export function durationLabel(minutes: number | null): string {
  if (minutes == null || !Number.isFinite(minutes)) return '';
  const m = Math.max(0, Math.round(minutes));
  if (m < 60) return `${m}m`;
  if (m < 24 * 60) {
    return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`;
  }
  return `${Math.floor(m / 1440)}d ${Math.floor((m % 1440) / 60)}h`;
}

/** A rider's name, from their account or the name the office gave. */
const RIDER_NAME = (user: string, named: string) =>
  sql.raw(
    `coalesce(nullif(trim(concat_ws(' ', ${user}.first_name, ${user}.last_name)), ''), nullif(trim(${named}), ''))`,
  );

/**
 * Deliveries by the company's own riders (order_deliveries): each one,
 * and how each rider did. Courier shipments aren't here; Dispatch
 * Summary has what was sent.
 */
@Injectable()
export class DeliveryReportService {
  constructor(@Inject(DRIZZLE) private readonly drizzle: db) {}

  /**
   * Each delivery created in the period: where it went, who has it or
   * took it, how long it was out and how it was confirmed, and how many
   * times it couldn't be delivered.
   */
  async deliveryDetailsData(q: ReportQuery): Promise<ReportData> {
    const zone = safeZone(q.timezone);

    const result = await this.drizzle.execute<{
      order_id: string | null;
      order_number: string | null;
      created: string;
      customer: string | null;
      city: string | null;
      state: string | null;
      location: string | null;
      rider: string | null;
      status: string;
      delivered: string | null;
      minutes: number | null;
      verified_by: string | null;
      failed_count: number | null;
      failed_reason: string | null;
      paid: boolean;
    }>(sql`
      SELECT o.id AS order_id,
             o.order_number,
             ${sql.raw(`date(d.created_at at time zone '${zone}')`)} AS created,
             coalesce(
               nullif(trim(concat_ws(' ', o.shipping_address ->> 'firstName', o.shipping_address ->> 'lastName')), ''),
               nullif(trim(c.display_name), '')
             ) AS customer,
             o.shipping_address ->> 'city' AS city,
             o.shipping_address ->> 'state' AS state,
             l.name AS location,
             ${RIDER_NAME('u', 'd.rider_name')} AS rider,
             d.status,
             ${sql.raw(`to_char(d.delivered_at at time zone '${zone}', 'YYYY-MM-DD HH24:MI')`)} AS delivered,
             CASE
               WHEN d.delivered_at IS NOT NULL AND d.out_at IS NOT NULL
               THEN round(extract(epoch FROM (d.delivered_at - d.out_at)) / 60)::int
             END AS minutes,
             d.verified_by,
             d.failed_count,
             d.failed_reason,
             o.paid_at IS NOT NULL AS paid
      FROM order_deliveries d
      LEFT JOIN orders o ON o.id = d.order_id
      LEFT JOIN customers c ON c.id = o.customer_id
      LEFT JOIN inventory_locations l ON l.id = d.location_id
      LEFT JOIN users u ON u.id = d.assigned_user_id
      WHERE d.company_id = ${q.companyId}
        ${q.from ? sql`AND d.created_at >= ${new Date(q.from).toISOString()}::timestamptz` : sql``}
        ${q.to ? sql`AND d.created_at <= ${new Date(q.to).toISOString()}::timestamptz` : sql``}
        ${q.storeId ? sql`AND d.store_id = ${q.storeId}` : sql``}
        ${q.locationId ? sql`AND d.location_id = ${q.locationId}` : sql``}
      ORDER BY d.created_at DESC, d.id
    `);

    const rows = result.rows.map((r) => {
      const failed = Number(r.failed_count ?? 0);
      return {
        orderId: r.order_id ?? '',
        date: String(r.created ?? ''),
        order: r.order_number ?? '—',
        customer: (r.customer ?? '').trim() || '—',
        area:
          [r.city, r.state]
            .map((p) => (p ?? '').trim())
            .filter((p, i, all) => p && all.indexOf(p) === i)
            .join(', ') || '—',
        location: (r.location ?? '').trim() || '—',
        rider: (r.rider ?? '').trim(),
        status: STATUS[r.status] ?? humanLabel(r.status),
        delivered: r.delivered ?? '',
        minutes: r.minutes == null ? null : Number(r.minutes),
        proof: r.verified_by
          ? (PROOF[r.verified_by] ?? humanLabel(r.verified_by))
          : '',
        failed,
        // Cleared once it's delivered, so only a delivery still open
        // says why the last try failed.
        lastFailure: r.failed_reason
          ? (FAILED_REASONS[r.failed_reason as keyof typeof FAILED_REASONS] ??
            humanLabel(r.failed_reason))
          : '',
        paid: r.paid ? 'Yes' : 'No',
      };
    });

    const delivered = rows.filter((r) => r.delivered);
    const timed = rows.filter((r) => r.minutes != null);
    const average = timed.length
      ? timed.reduce((t, r) => t + (r.minutes ?? 0), 0) / timed.length
      : null;

    return {
      columns: [
        { field: 'date', title: 'Date' },
        {
          field: 'order',
          title: 'Order',
          linkTo: { hrefBase: '/sales/orders', idField: 'orderId' },
        },
        { field: 'customer', title: 'Customer' },
        { field: 'area', title: 'Area' },
        { field: 'location', title: 'From' },
        { field: 'rider', title: 'Rider' },
        { field: 'status', title: 'Status' },
        { field: 'delivered', title: 'Delivered' },
        { field: 'time', title: 'Time out', align: 'right' },
        { field: 'proof', title: 'Confirmed by' },
        { field: 'failed', title: 'Failed attempts', align: 'right' },
        { field: 'lastFailure', title: 'Last failure' },
        { field: 'paid', title: 'Paid' },
      ],
      rows: rows.map(({ minutes, ...r }) => ({
        ...r,
        time: durationLabel(minutes),
      })),
      totals: rows.length
        ? {
            date: 'Total',
            order: `${rows.length} ${rows.length === 1 ? 'delivery' : 'deliveries'}`,
            customer: '',
            area: '',
            location: '',
            rider: '',
            status: `${delivered.length} delivered`,
            delivered: '',
            time: average == null ? '' : `${durationLabel(average)} avg`,
            proof: '',
            failed: rows.reduce((t, r) => t + r.failed, 0),
            lastFailure: '',
            paid: '',
          }
        : null,
      period: q.from && q.to ? { from: q.from, to: q.to } : null,
      emptyMessage: 'No deliveries were created in this period.',
      note: rows.length
        ? "Time out runs from when the rider set off on the try that delivered it. The rider is who has it, or who delivered it: a failed try puts it back in the queue with nobody's name on it."
        : undefined,
    };
  }

  /**
   * How each rider did in the period: deliveries made (by the day they
   * were delivered), tries that failed (by the day they failed), how many
   * went first time, how many without the customer's code, and how long
   * they were out.
   */
  async deliveryRidersData(q: ReportQuery): Promise<ReportData> {
    const from = q.from ? new Date(q.from).toISOString() : null;
    const to = q.to ? new Date(q.to).toISOString() : null;

    const delivered = await this.drizzle.execute<{
      rider_key: string;
      rider: string | null;
      delivered: string | number;
      first_time: string | number;
      without_code: string | number;
      minutes: string | number | null;
      timed: string | number;
    }>(sql`
      SELECT coalesce(
               d.assigned_user_id::text,
               'named:' || lower(nullif(trim(d.rider_name), '')),
               'none'
             ) AS rider_key,
             ${RIDER_NAME('u', 'd.rider_name')} AS rider,
             count(*) AS delivered,
             count(*) FILTER (WHERE d.failed_count = 0) AS first_time,
             count(*) FILTER (WHERE d.verified_by = 'fallback') AS without_code,
             sum(extract(epoch FROM (d.delivered_at - d.out_at)) / 60)
               FILTER (WHERE d.out_at IS NOT NULL) AS minutes,
             count(*) FILTER (WHERE d.out_at IS NOT NULL) AS timed
      FROM order_deliveries d
      LEFT JOIN users u ON u.id = d.assigned_user_id
      WHERE d.company_id = ${q.companyId}
        AND d.status = 'delivered'
        AND d.delivered_at IS NOT NULL
        ${from ? sql`AND d.delivered_at >= ${from}::timestamptz` : sql``}
        ${to ? sql`AND d.delivered_at <= ${to}::timestamptz` : sql``}
        ${q.storeId ? sql`AND d.store_id = ${q.storeId}` : sql``}
        ${q.locationId ? sql`AND d.location_id = ${q.locationId}` : sql``}
      GROUP BY 1, 2
    `);

    // A failed try puts the delivery back in the queue without its rider,
    // so who rode it comes from the event: the rider it names, else (for
    // events from before it named them) whoever recorded it.
    const riderId = sql.raw(`e.meta ->> 'riderId'`);
    const riderName = sql.raw(`nullif(trim(e.meta ->> 'riderName'), '')`);
    const failed = await this.drizzle.execute<{
      rider_key: string;
      rider: string | null;
      failed: string | number;
    }>(sql`
      SELECT CASE
               WHEN ${riderId} IS NOT NULL THEN ${riderId}
               WHEN ${riderName} IS NOT NULL THEN 'named:' || lower(${riderName})
               ELSE coalesce(e.actor_user_id::text, 'none')
             END AS rider_key,
             coalesce(nullif(trim(concat_ws(' ', u.first_name, u.last_name)), ''), ${riderName}) AS rider,
             count(*) AS failed
      FROM order_events e
      JOIN order_deliveries d ON d.id::text = e.meta ->> 'deliveryId'
      LEFT JOIN users u ON u.id = CASE
               WHEN ${riderId} IS NOT NULL THEN (${riderId})::uuid
               WHEN ${riderName} IS NOT NULL THEN NULL
               ELSE e.actor_user_id
             END
      WHERE e.company_id = ${q.companyId}
        AND e.type = 'delivery_failed'
        ${from ? sql`AND e.created_at >= ${from}::timestamptz` : sql``}
        ${to ? sql`AND e.created_at <= ${to}::timestamptz` : sql``}
        ${q.storeId ? sql`AND d.store_id = ${q.storeId}` : sql``}
        ${q.locationId ? sql`AND d.location_id = ${q.locationId}` : sql``}
      GROUP BY 1, 2
    `);

    type Rider = {
      name: string;
      delivered: number;
      firstTime: number;
      failed: number;
      withoutCode: number;
      minutes: number;
      timed: number;
    };
    const byRider = new Map<string, Rider>();
    const riderOf = (key: string, name: string | null) => {
      const seen = byRider.get(key);
      if (seen) {
        if (!seen.name && name?.trim()) seen.name = name.trim();
        return seen;
      }
      const r: Rider = {
        name: name?.trim() ?? '',
        delivered: 0,
        firstTime: 0,
        failed: 0,
        withoutCode: 0,
        minutes: 0,
        timed: 0,
      };
      byRider.set(key, r);
      return r;
    };
    for (const d of delivered.rows) {
      const r = riderOf(d.rider_key, d.rider);
      r.delivered += Number(d.delivered ?? 0);
      r.firstTime += Number(d.first_time ?? 0);
      r.withoutCode += Number(d.without_code ?? 0);
      r.minutes += Number(d.minutes ?? 0);
      r.timed += Number(d.timed ?? 0);
    }
    for (const f of failed.rows) {
      riderOf(f.rider_key, f.rider).failed += Number(f.failed ?? 0);
    }

    const percent = (part: number, whole: number) =>
      whole ? `${Math.round((part / whole) * 100)}%` : '';
    const line = (r: Rider) => ({
      delivered: r.delivered,
      firstTime: r.firstTime,
      failed: r.failed,
      success: percent(r.delivered, r.delivered + r.failed),
      withoutCode: r.withoutCode,
      average: r.timed ? durationLabel(r.minutes / r.timed) : '',
    });

    const riders = [...byRider.values()].sort(
      (a, b) =>
        b.delivered - a.delivered ||
        b.failed - a.failed ||
        a.name.localeCompare(b.name),
    );
    const rows = riders.map((r) => ({
      rider: r.name || 'No rider',
      ...line(r),
    }));
    const all = riders.reduce<Rider>(
      (t, r) => ({
        name: '',
        delivered: t.delivered + r.delivered,
        firstTime: t.firstTime + r.firstTime,
        failed: t.failed + r.failed,
        withoutCode: t.withoutCode + r.withoutCode,
        minutes: t.minutes + r.minutes,
        timed: t.timed + r.timed,
      }),
      {
        name: '',
        delivered: 0,
        firstTime: 0,
        failed: 0,
        withoutCode: 0,
        minutes: 0,
        timed: 0,
      },
    );

    return {
      columns: [
        { field: 'rider', title: 'Rider' },
        { field: 'delivered', title: 'Delivered', align: 'right' },
        { field: 'firstTime', title: 'First time', align: 'right' },
        { field: 'failed', title: 'Failed attempts', align: 'right' },
        { field: 'success', title: 'Success rate', align: 'right' },
        { field: 'withoutCode', title: 'Without the code', align: 'right' },
        { field: 'average', title: 'Average time out', align: 'right' },
      ],
      rows,
      totals: rows.length ? { rider: 'Total', ...line(all) } : null,
      period: q.from && q.to ? { from: q.from, to: q.to } : null,
      emptyMessage: 'Nothing was delivered or tried in this period.',
      note: rows.length
        ? 'Delivered counts by the day it was delivered, failed attempts by the day they failed. First time is delivered with no failed try before. Success rate is delivered out of every try. Without the code is delivered with a photo when the customer had no code.'
        : undefined,
    };
  }
}
