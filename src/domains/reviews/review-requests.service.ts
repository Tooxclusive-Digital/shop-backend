import {
  BadRequestException,
  GoneException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import { randomBytes } from 'crypto';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  appointments,
  companies,
  companySettings,
  customers,
  orderItems,
  orders,
  productReviews,
  products,
  reviewRequests,
  services,
  stores,
} from 'src/infrastructure/drizzle/schema';
import { CacheService } from 'src/infrastructure/cache/cache.service';
import { CompanySettingsService } from 'src/domains/company-settings/company-settings.service';
import { StoresService } from 'src/domains/commerce/stores/stores.service';
import { CreditService } from 'src/domains/subscriptions/credits/credits.service';
import { EMAIL_CREDIT_COST } from 'src/domains/subscriptions/credits/inputs/credits.types';
import { ReviewRequestNotificationService } from 'src/domains/notification/email/services/review-request-notification.service';
import { SubmitRequestReviewsInput } from './input/submit-request-reviews.type';
import { isReviewEmailHour } from './review-email-hours';
import { reviewsOnAtStore } from './reviews-plugin.sql';

/** company_settings key: `{ enabled, since }` for the review request emails. */
export const REVIEW_REQUEST_SETTING = 'reviews.request_emails';

const DAY_MS = 24 * 60 * 60 * 1000;
// A link stays usable for two months: people review late.
const REQUEST_TTL_MS = 60 * DAY_MS;
// The email waits until the order has been with the customer a while.
const ORDER_WAIT = '2 days';
// A delivery order nobody marked delivered still gets one, later.
const UNDELIVERED_WAIT = '7 days';
// After an appointment ends.
const APPOINTMENT_WAIT = '1 day';
// Nothing older than this is emailed: a sweep that was off for a week
// shouldn't mail every order from last month.
const LOOKBACK = '14 days';
// Per company per sweep.
const SWEEP_LIMIT = 200;

type RequestSetting = { enabled: boolean; since: string | null };

type RequestItem = {
  productId: string | null;
  serviceId: string | null;
  name: string;
  imageUrl: string | null;
};

type RequestRow = typeof reviewRequests.$inferSelect;

/**
 * Review requests: the link a customer opens to review what they
 * bought, and the only way a review becomes verified.
 */
@Injectable()
export class ReviewRequestsService {
  private readonly logger = new Logger(ReviewRequestsService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly cache: CacheService,
    private readonly companySettings: CompanySettingsService,
    private readonly stores: StoresService,
    private readonly credits: CreditService,
    private readonly notifications: ReviewRequestNotificationService,
  ) {}

  // ── Settings (admin) ──────────────────────────────────────────────────────

  private async readSetting(companyId: string): Promise<RequestSetting> {
    const value = (await this.companySettings.getSetting(
      companyId,
      REVIEW_REQUEST_SETTING,
    )) as Partial<RequestSetting> | null | undefined;
    return {
      enabled: value?.enabled === true,
      since: typeof value?.since === 'string' ? value.since : null,
    };
  }

  async getSettings(companyId: string) {
    const [setting, pluginOn] = await Promise.all([
      this.readSetting(companyId),
      this.companySettings.isPluginEnabled(companyId, 'reviews'),
    ]);
    return {
      pluginEnabled: pluginOn,
      requestEmails: setting.enabled,
      since: setting.since,
    };
  }

  /**
   * Turning emails on starts from now: orders that finished before then
   * are never mailed, so switching it on doesn't send a backlog.
   */
  async setRequestEmails(companyId: string, enabled: boolean) {
    const current = await this.readSetting(companyId);
    const since =
      enabled && !current.enabled
        ? new Date().toISOString()
        : (current.since ?? (enabled ? new Date().toISOString() : null));
    await this.companySettings.setSetting(companyId, REVIEW_REQUEST_SETTING, {
      enabled,
      since,
    });
    return this.getSettings(companyId);
  }

  // ── A link for one order or appointment (admin) ──────────────────────────

  /**
   * The review link for a finished order or appointment, to send by
   * WhatsApp or text. The same link the email carries, if one went out.
   */
  async linkFor(
    companyId: string,
    input: { orderId?: string; appointmentId?: string },
  ) {
    if (!!input.orderId === !!input.appointmentId) {
      throw new BadRequestException('Give an order or an appointment.');
    }
    if (!(await this.companySettings.isPluginEnabled(companyId, 'reviews'))) {
      throw new BadRequestException(
        'Turn on Reviews in Plugins to ask for reviews.',
      );
    }

    const subject = input.orderId
      ? await this.orderSubject(companyId, input.orderId)
      : await this.appointmentSubject(companyId, input.appointmentId!);
    if (
      !(await this.companySettings.isPluginOnForStore(
        companyId,
        'reviews',
        subject.storeId,
      ))
    ) {
      throw new BadRequestException(
        'Reviews is off for this store. Turn it on for the store in Plugins → Reviews.',
      );
    }

    const storeUrl = await this.storeUrl(companyId, subject.storeId);
    if (!storeUrl) {
      throw new BadRequestException(
        "This store doesn't have a website address yet, so there's nowhere for the link to go.",
      );
    }

    const request = await this.findOrCreate(companyId, subject);
    return {
      url: this.reviewUrl(storeUrl, request.token),
      expiresAt: request.expiresAt,
    };
  }

  // ── The customer's page (storefront) ─────────────────────────────────────

  async getForCustomer(companyId: string, token: string) {
    const request = await this.findByToken(companyId, token);
    return this.view(companyId, request);
  }

  async submit(
    companyId: string,
    token: string,
    input: SubmitRequestReviewsInput,
  ) {
    const request = await this.findByToken(companyId, token);
    if (request.expiresAt < new Date()) {
      throw new GoneException('This review link has expired.');
    }

    const name = (input.name ?? '').trim().slice(0, 80) || request.name || '';
    if (!name) throw new BadRequestException('Add your name.');

    const items = await this.itemsFor(companyId, request);
    const reviews = input.reviews ?? [];
    if (!reviews.length) throw new BadRequestException('Rate at least one.');

    const now = new Date();
    for (const r of reviews) {
      const item = items.find((i) =>
        r.serviceId
          ? i.serviceId === r.serviceId
          : !!r.productId && i.productId === r.productId,
      );
      if (!item) {
        throw new BadRequestException(
          "That item isn't part of this order, so it can't be reviewed here.",
        );
      }
      const rating = Number(r.rating);
      if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
        throw new BadRequestException('Ratings go from 1 to 5 stars.');
      }
      const text = (r.review ?? '').trim().slice(0, 2000);

      const existing = await this.db.query.productReviews.findFirst({
        where: and(
          eq(productReviews.companyId, companyId),
          isNull(productReviews.deletedAt),
          request.orderId
            ? and(
                eq(productReviews.orderId, request.orderId),
                eq(productReviews.productId, item.productId!),
              )
            : eq(productReviews.appointmentId, request.appointmentId!),
        ),
      });

      if (existing) {
        // The link opened again: an edit, not a second review. A review
        // the merchant took down stays down.
        await this.db
          .update(productReviews)
          .set({ rating, review: text, authorName: name, updatedAt: now })
          .where(eq(productReviews.id, existing.id));
      } else {
        await this.db.insert(productReviews).values({
          companyId,
          storeId: request.storeId,
          productId: item.productId,
          serviceId: item.serviceId,
          orderId: request.orderId,
          appointmentId: request.appointmentId,
          userId: request.customerId,
          authorName: name,
          authorEmail: request.email ?? '',
          rating,
          review: text,
          verified: true,
          // A real buyer: shown straight away. The merchant can still
          // take it down from Reviews.
          isApproved: true,
          approvedAt: now,
          createdAt: now,
          updatedAt: now,
        });
      }
    }

    const view = await this.view(companyId, request);
    if (!request.completedAt && view.items.every((i) => i.review)) {
      await this.db
        .update(reviewRequests)
        .set({ completedAt: now })
        .where(eq(reviewRequests.id, request.id));
    }

    await this.cache.bumpCompanyVersion(companyId);
    return view;
  }

  // ── The sweep (cron) ──────────────────────────────────────────────────────

  /**
   * Emails a review request for each order and appointment that
   * finished a little while ago, for companies with Reviews on and
   * request emails turned on. One email per order or appointment, ever.
   * Only in the company's sending hours (review-email-hours.ts); what
   * falls due outside them goes out in the next one.
   */
  async sendDue(now: Date = new Date()): Promise<void> {
    const rows = await this.db
      .select({
        companyId: companySettings.companyId,
        value: companySettings.value,
        timezone: companies.timezone,
      })
      .from(companySettings)
      .innerJoin(companies, eq(companies.id, companySettings.companyId))
      .where(eq(companySettings.key, REVIEW_REQUEST_SETTING));

    for (const row of rows) {
      const setting = row.value as Partial<RequestSetting> | null;
      if (setting?.enabled !== true || typeof setting.since !== 'string') {
        continue;
      }
      if (!isReviewEmailHour(row.timezone, now)) continue;
      try {
        if (
          !(await this.companySettings.isPluginEnabled(
            row.companyId,
            'reviews',
          ))
        ) {
          continue;
        }
        await this.sendDueForCompany(row.companyId, new Date(setting.since));
      } catch (err: any) {
        this.logger.warn(
          `[ReviewRequests] Sweep failed for company ${row.companyId}: ${err?.message}`,
        );
      }
    }
  }

  // Stores with Reviews switched off are left out in the queries rather
  // than skipped after: their orders never get a request, so they would
  // fill the limit on every sweep and hold up the other stores.
  private async sendDueForCompany(companyId: string, since: Date) {
    const dueOrders = await this.db.execute<{
      id: string;
      store_id: string;
      customer_id: string;
      email: string;
      first_name: string | null;
      last_name: string | null;
    }>(sql`
      SELECT o.id, o.store_id, o.customer_id, c.billing_email AS email,
             c.first_name, c.last_name
      FROM orders o
      JOIN customers c ON c.id = o.customer_id
      LEFT JOIN order_deliveries od ON od.order_id = o.id
      LEFT JOIN review_requests rr ON rr.order_id = o.id
      WHERE o.company_id = ${companyId}
        AND o.status = 'fulfilled'
        AND o.fulfilled_at >= ${since.toISOString()}
        AND rr.id IS NULL
        AND ${reviewsOnAtStore(sql`o.company_id`, sql`o.store_id`)}
        AND coalesce(c.billing_email, '') <> ''
        AND c.email_bounced = false
        AND EXISTS (
          SELECT 1 FROM order_items oi
          WHERE oi.order_id = o.id AND oi.product_id IS NOT NULL
        )
        AND (CASE
              WHEN od.id IS NULL THEN o.fulfilled_at + ${ORDER_WAIT}::interval
              WHEN od.delivered_at IS NOT NULL THEN od.delivered_at + ${ORDER_WAIT}::interval
              ELSE o.fulfilled_at + ${UNDELIVERED_WAIT}::interval
            END) BETWEEN now() - ${LOOKBACK}::interval AND now()
      ORDER BY o.fulfilled_at
      LIMIT ${SWEEP_LIMIT}
    `);

    const dueAppointments = await this.db.execute<{
      id: string;
      store_id: string;
      customer_id: string | null;
      email: string;
      guest_name: string;
    }>(sql`
      SELECT a.id, a.store_id, a.customer_id, a.guest_email AS email,
             a.guest_name
      FROM appointments a
      LEFT JOIN review_requests rr ON rr.appointment_id = a.id
      WHERE a.company_id = ${companyId}
        AND a.status IN ('confirmed', 'completed')
        AND a.end_at >= ${since.toISOString()}
        AND rr.id IS NULL
        AND ${reviewsOnAtStore(sql`a.company_id`, sql`a.store_id`)}
        AND coalesce(a.guest_email, '') <> ''
        AND a.end_at + ${APPOINTMENT_WAIT}::interval
            BETWEEN now() - ${LOOKBACK}::interval AND now()
      ORDER BY a.end_at
      LIMIT ${SWEEP_LIMIT}
    `);

    const due = [
      ...dueOrders.rows.map((o) => ({
        orderId: o.id,
        appointmentId: null as string | null,
        storeId: o.store_id,
        customerId: o.customer_id,
        email: o.email,
        name: [o.first_name, o.last_name].filter(Boolean).join(' ') || null,
      })),
      ...dueAppointments.rows.map((a) => ({
        orderId: null as string | null,
        appointmentId: a.id,
        storeId: a.store_id,
        customerId: a.customer_id,
        email: a.email,
        name: a.guest_name || null,
      })),
    ];
    if (!due.length) return;

    for (const d of due) {
      const storeUrl = await this.storeUrl(companyId, d.storeId);
      if (!storeUrl) continue; // nowhere to send them; nothing spent

      // The row first: its unique index stops a second sweep sending
      // the same request twice.
      const [request] = await this.db
        .insert(reviewRequests)
        .values({
          companyId,
          storeId: d.storeId,
          orderId: d.orderId,
          appointmentId: d.appointmentId,
          customerId: d.customerId,
          name: d.name,
          email: d.email.trim().toLowerCase(),
          token: newToken(),
          expiresAt: new Date(Date.now() + REQUEST_TTL_MS),
        })
        .onConflictDoNothing()
        .returning();
      if (!request) continue;

      try {
        await this.credits.debit(
          companyId,
          EMAIL_CREDIT_COST,
          'email',
          'review-request',
          request.id,
        );
      } catch (err: any) {
        // Out of credits: undo, so it goes out on a later sweep once
        // they top up (inside the lookback), and stop for this company.
        await this.db
          .delete(reviewRequests)
          .where(eq(reviewRequests.id, request.id));
        this.logger.warn(
          `[ReviewRequests] No credits for company ${companyId}: ${err?.message}`,
        );
        return;
      }

      try {
        const view = await this.view(companyId, request);
        await this.notifications.sendReviewRequest({
          companyId,
          storeId: d.storeId,
          storeName: view.storeName,
          to: request.email!,
          customerName: firstName(d.name),
          kind: view.kind,
          reference: view.reference,
          items: view.items.map((i) => ({
            name: i.name,
            imageUrl: i.imageUrl,
          })),
          reviewUrl: this.reviewUrl(storeUrl, request.token),
        });
        await this.db
          .update(reviewRequests)
          .set({ emailedAt: new Date() })
          .where(eq(reviewRequests.id, request.id));
      } catch (err: any) {
        // Kept, not retried: the credit is spent and a second attempt
        // could reach them twice. The merchant can still copy the link.
        this.logger.warn(
          `[ReviewRequests] Email failed for request ${request.id}: ${err?.message}`,
        );
      }
    }
  }

  // ── Helpers ───────────────────────────────────────────────────────────────

  private async findByToken(companyId: string, token: string) {
    const clean = (token ?? '').trim();
    if (!clean || clean.length > 64) {
      throw new NotFoundException('This review link is not valid.');
    }
    const request = await this.db.query.reviewRequests.findFirst({
      where: and(
        eq(reviewRequests.companyId, companyId),
        eq(reviewRequests.token, clean),
      ),
    });
    if (!request) throw new NotFoundException('This review link is not valid.');
    if (
      !(await this.companySettings.isPluginOnForStore(
        companyId,
        'reviews',
        request.storeId,
      ))
    ) {
      throw new NotFoundException('This store is not taking reviews.');
    }
    return request;
  }

  private async findOrCreate(
    companyId: string,
    subject: {
      orderId: string | null;
      appointmentId: string | null;
      storeId: string;
      customerId: string | null;
      name: string | null;
      email: string | null;
    },
  ): Promise<RequestRow> {
    const existing = await this.db.query.reviewRequests.findFirst({
      where: and(
        eq(reviewRequests.companyId, companyId),
        subject.orderId
          ? eq(reviewRequests.orderId, subject.orderId)
          : eq(reviewRequests.appointmentId, subject.appointmentId!),
      ),
    });

    if (existing) {
      if (existing.expiresAt > new Date()) return existing;
      // Expired: the same request, a fresh link.
      const [renewed] = await this.db
        .update(reviewRequests)
        .set({
          token: newToken(),
          expiresAt: new Date(Date.now() + REQUEST_TTL_MS),
        })
        .where(eq(reviewRequests.id, existing.id))
        .returning();
      return renewed;
    }

    const [created] = await this.db
      .insert(reviewRequests)
      .values({
        companyId,
        storeId: subject.storeId,
        orderId: subject.orderId,
        appointmentId: subject.appointmentId,
        customerId: subject.customerId,
        name: subject.name,
        email: subject.email?.trim().toLowerCase() || null,
        token: newToken(),
        expiresAt: new Date(Date.now() + REQUEST_TTL_MS),
      })
      .onConflictDoNothing()
      .returning();
    if (created) return created;

    // Made at the same moment by the sweep: use that one.
    return (await this.db.query.reviewRequests.findFirst({
      where: subject.orderId
        ? eq(reviewRequests.orderId, subject.orderId)
        : eq(reviewRequests.appointmentId, subject.appointmentId!),
    }))!;
  }

  private async orderSubject(companyId: string, orderId: string) {
    const [row] = await this.db
      .select({
        id: orders.id,
        status: orders.status,
        storeId: orders.storeId,
        customerId: orders.customerId,
        firstName: customers.firstName,
        lastName: customers.lastName,
        email: customers.billingEmail,
      })
      .from(orders)
      .leftJoin(customers, eq(customers.id, orders.customerId))
      .where(and(eq(orders.companyId, companyId), eq(orders.id, orderId)));
    if (!row) throw new NotFoundException('Order not found');
    if (row.status !== 'fulfilled') {
      throw new BadRequestException(
        'Ask for a review once the order is fulfilled.',
      );
    }
    const hasProducts = await this.db
      .select({ id: orderItems.id })
      .from(orderItems)
      .where(
        and(
          eq(orderItems.orderId, orderId),
          sql`${orderItems.productId} IS NOT NULL`,
        ),
      )
      .limit(1);
    if (!hasProducts.length) {
      throw new BadRequestException('This order has no products to review.');
    }
    return {
      orderId: row.id,
      appointmentId: null,
      storeId: row.storeId,
      customerId: row.customerId,
      name: [row.firstName, row.lastName].filter(Boolean).join(' ') || null,
      email: row.email,
    };
  }

  private async appointmentSubject(companyId: string, appointmentId: string) {
    const row = await this.db.query.appointments.findFirst({
      where: and(
        eq(appointments.companyId, companyId),
        eq(appointments.id, appointmentId),
      ),
    });
    if (!row) throw new NotFoundException('Appointment not found');
    if (row.status !== 'confirmed' && row.status !== 'completed') {
      throw new BadRequestException(
        'Ask for a review once the appointment has happened.',
      );
    }
    return {
      orderId: null,
      appointmentId: row.id,
      storeId: row.storeId,
      customerId: row.customerId,
      name: row.guestName || null,
      email: row.guestEmail,
    };
  }

  /** What's on the request: an order's products, or the booked service. */
  private async itemsFor(
    companyId: string,
    request: RequestRow,
  ): Promise<RequestItem[]> {
    if (request.orderId) {
      const lines = await this.db
        .select({
          productId: orderItems.productId,
          lineName: orderItems.name,
          productName: products.name,
          imageUrl: sql<string | null>`(
            SELECT pi.url FROM product_images pi
            WHERE pi.product_id = ${orderItems.productId}
            ORDER BY (pi.id = ${products.defaultImageId}) DESC, pi.position
            LIMIT 1
          )`,
        })
        .from(orderItems)
        .leftJoin(products, eq(products.id, orderItems.productId))
        .where(
          and(
            eq(orderItems.orderId, request.orderId),
            eq(orderItems.companyId, companyId),
            sql`${orderItems.productId} IS NOT NULL`,
          ),
        )
        .orderBy(asc(orderItems.name));

      // One per product: two sizes of the same shirt are one review.
      const seen = new Set<string>();
      const items: RequestItem[] = [];
      for (const l of lines) {
        if (!l.productId || seen.has(l.productId)) continue;
        seen.add(l.productId);
        items.push({
          productId: l.productId,
          serviceId: null,
          name: l.productName ?? l.lineName,
          imageUrl: l.imageUrl,
        });
      }
      return items;
    }

    const [svc] = await this.db
      .select({
        serviceId: services.id,
        name: services.name,
        imageUrl: sql<string | null>`(
          SELECT m.url FROM service_images si
          JOIN media m ON m.id = si.media_id
          WHERE si.service_id = ${services.id}
          ORDER BY si.position
          LIMIT 1
        )`,
      })
      .from(appointments)
      .innerJoin(services, eq(services.id, appointments.serviceId))
      .where(
        and(
          eq(appointments.companyId, companyId),
          eq(appointments.id, request.appointmentId!),
        ),
      );
    return svc
      ? [
          {
            productId: null,
            serviceId: svc.serviceId,
            name: svc.name,
            imageUrl: svc.imageUrl,
          },
        ]
      : [];
  }

  private async view(companyId: string, request: RequestRow) {
    const items = await this.itemsFor(companyId, request);

    const reviews = await this.db
      .select({
        productId: productReviews.productId,
        serviceId: productReviews.serviceId,
        rating: productReviews.rating,
        review: productReviews.review,
        authorName: productReviews.authorName,
      })
      .from(productReviews)
      .where(
        and(
          eq(productReviews.companyId, companyId),
          isNull(productReviews.deletedAt),
          request.orderId
            ? eq(productReviews.orderId, request.orderId)
            : eq(productReviews.appointmentId, request.appointmentId!),
        ),
      );

    const [store] = request.storeId
      ? await this.db
          .select({ name: stores.name })
          .from(stores)
          .where(eq(stores.id, request.storeId))
      : [];

    let reference = '';
    let date: Date | null = null;
    if (request.orderId) {
      const [o] = await this.db
        .select({ number: orders.orderNumber, at: orders.fulfilledAt })
        .from(orders)
        .where(eq(orders.id, request.orderId));
      reference = o?.number ?? '';
      date = o?.at ?? null;
    } else {
      const [a] = await this.db
        .select({ at: appointments.startAt })
        .from(appointments)
        .where(eq(appointments.id, request.appointmentId!));
      reference = items[0]?.name ?? '';
      date = a?.at ?? null;
    }

    return {
      storeName: store?.name ?? '',
      kind: request.orderId ? ('order' as const) : ('appointment' as const),
      reference,
      date,
      // Signed with first name and initial unless they change it.
      name: reviews[0]?.authorName ?? displayName(request.name),
      expired: request.expiresAt < new Date(),
      items: items.map((i) => {
        const r = reviews.find((x) =>
          i.serviceId
            ? x.serviceId === i.serviceId
            : x.productId === i.productId,
        );
        return {
          ...i,
          review: r ? { rating: r.rating, review: r.review } : null,
        };
      }),
    };
  }

  private async storeUrl(companyId: string, storeId: string | null) {
    if (!storeId) return null;
    try {
      const { url } = await this.stores.getPrimaryStoreUrl(companyId, storeId);
      return url;
    } catch {
      return null; // the store was removed
    }
  }

  private reviewUrl(storeUrl: string, token: string) {
    return `${storeUrl.replace(/\/+$/, '')}/review/${encodeURIComponent(token)}`;
  }
}

function newToken() {
  return randomBytes(24).toString('base64url');
}

function firstName(name: string | null) {
  return name?.trim().split(/\s+/)[0] || null;
}

/** "Amaka Okoye" → "Amaka O." */
function displayName(name: string | null) {
  const parts = (name ?? '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '';
  if (parts.length === 1) return parts[0];
  return `${parts[0]} ${parts[parts.length - 1][0].toUpperCase()}.`;
}
