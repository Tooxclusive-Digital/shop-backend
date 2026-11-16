import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  carts,
  inventoryItems,
  invoices,
  orders,
  products,
  productVariants,
} from 'src/infrastructure/drizzle/schema';
import { User } from 'src/domains/iam/types/user.type';
import { POSService } from 'src/domains/commerce/orders/pos.service';
import { ManualOrdersService } from 'src/domains/commerce/orders/manual-orders.service';
import { OrdersService } from 'src/domains/commerce/orders/orders.service';
import { QuoteService } from 'src/domains/commerce/quote/quote.service';
import { InvoiceService } from 'src/domains/billing/invoice/invoice.service';
import { ExpensesService } from 'src/domains/expenses/expenses.service';
import { QuoteSendService } from 'src/domains/commerce/quote/quote-send.service';
import { CartService } from 'src/domains/commerce/cart/cart.service';
import { CheckoutService } from 'src/domains/commerce/checkout/checkout.service';
import { PaymentService } from 'src/domains/billing/payment/services/payment.service';
import { DealsService } from 'src/domains/pipeline/deals.service';
import { DealActivitiesService } from 'src/domains/pipeline/deal-activities.service';
import { DealSource } from 'src/infrastructure/drizzle/schema/enum.schema';
import { InventoryTransfersService } from 'src/domains/commerce/inventory/services/inventory-transfers.service';
import { CampaignService } from 'src/domains/campaigns/services/campaigns.service';
import { BlogService } from 'src/domains/blog/blog.service';
import { BlogPostStatus } from 'src/domains/blog/input/create-blog-post.type';
import { DiscountCodesService } from 'src/domains/commerce/discounts/services/discount-codes.service';
import { photoOf } from './itura-catalogue';
import { DEMO_STORE_DOMAIN } from './demo-store-domain';
import { DemoTimeline } from './demo-timeline';
import { DemoCtx, DemoCustomerRef } from './demo-setup.service';

/** Days of history before today. */
export const HISTORY_DAYS = 60;

type Variant = {
  id: string;
  productId: string;
  product: string;
  slug: string;
  title: string | null;
  category: string;
  price: number;
};

/** A website order, for the website visits that led to it (demo-traffic.ts). */
export type DemoWebsiteOrder = {
  at: Date;
  cartId: string | null;
  checkoutId: string | null;
  orderId: string;
  state: string;
  city: string;
  pages: { path: string; title: string }[];
};

export type DemoPipeline = {
  id: string;
  stages: { id: string; name: string }[];
};

type Line = { variantId: string; quantity: number };

type HistoryEvent = { at: Date; run: () => Promise<void> };

export type DemoHistoryInput = {
  ctx: DemoCtx;
  timeline: DemoTimeline;
  team: { cashier: User; manager: User; accountant: User; stock: User };
  customers: DemoCustomerRef[];
  expenseCategories: Map<string, string>;
  /** Variants whose stock is staged (low or sold out): never sold here. */
  staged: Set<string>;
  /** Category of each product, by product id. */
  categoryOf: Map<string, string>;
  /** The owner, with their permissions: who sets up deals. */
  owner: User;
  pipeline: DemoPipeline | null;
  shippingOptions: { lagos: string | null; nationwide: string | null };
};

const GUEST_FIRST = [
  'Temi',
  'Ayo',
  'Ese',
  'Kemi',
  'Dayo',
  'Nneka',
  'Bayo',
  'Funke',
  'Jide',
  'Ronke',
  'Efe',
  'Ijeoma',
];
const GUEST_LAST = [
  'Okonkwo',
  'Adeleke',
  'Ibekwe',
  'Danjuma',
  'Ogunbiyi',
  'Oyelaran',
  'Eze',
  'Akande',
  'Nwachukwu',
  'Bello',
];
const GUEST_PLACES: [string, string, string][] = [
  ['Lekki', 'Lagos', '14 Freedom Way'],
  ['Ikeja', 'Lagos', '9 Opebi Road'],
  ['Yaba', 'Lagos', '27 Murtala Muhammed Way'],
  ['Surulere', 'Lagos', '5 Bode Thomas Street'],
  ['Victoria Island', 'Lagos', '18 Adeola Odeku Street'],
  ['Wuse', 'FCT', '7 Adetokunbo Ademola Crescent'],
  ['Port Harcourt', 'Rivers', '30 Trans Amadi Road'],
  ['Ibadan', 'Oyo', '12 Bodija Road'],
];

/** Someone buying on the website for the first time, as a guest. */
function guest(n: number, rng: ReturnType<typeof seeded>): DemoCustomerRef {
  const firstName = rng.pick(GUEST_FIRST);
  const lastName = rng.pick(GUEST_LAST);
  const [city, state, line1] = rng.pick(GUEST_PLACES);
  return {
    id: '',
    firstName,
    lastName,
    city,
    state,
    line1,
    email: `${firstName}.${lastName}.${n}@example.com`.toLowerCase(),
    phone: `+23470000002${String(n % 100).padStart(2, '0')}`,
    name: `${firstName} ${lastName}`,
  };
}

/** Same history every night: a small seeded random generator. */
function seeded(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    int: (min: number, max: number) =>
      min + Math.floor(next() * (max - min + 1)),
    pick: <T>(list: T[]): T => list[Math.floor(next() * list.length)],
    chance: (p: number) => next() < p,
  };
}

/**
 * Two months of a busy Lagos shop for the demo store (docs/demo/plan.md):
 * till sales at the Lekki shop, Instagram and WhatsApp orders shipped from
 * Ikeja, quotes for hotels and interior designers, furniture deposits,
 * unpaid invoices, and the month's expenses. Every step goes through the
 * same services as the till, the order page and the quote page, and is
 * dated by the timeline (demo-timeline.ts).
 *
 * Steps that would fall after now are left undone, so the latest orders
 * are waiting for payment or to be shipped, as they would be.
 */
@Injectable()
export class DemoHistoryService {
  private readonly logger = new Logger(DemoHistoryService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly pos: POSService,
    private readonly manualOrders: ManualOrdersService,
    private readonly ordersService: OrdersService,
    private readonly quotes: QuoteService,
    private readonly invoiceService: InvoiceService,
    private readonly expenses: ExpensesService,
    private readonly quoteSend: QuoteSendService,
    private readonly carts: CartService,
    private readonly checkouts: CheckoutService,
    private readonly payments: PaymentService,
    private readonly deals: DealsService,
    private readonly dealActivities: DealActivitiesService,
    private readonly transfers: InventoryTransfersService,
    private readonly campaigns: CampaignService,
    private readonly blog: BlogService,
    private readonly discountCodes: DiscountCodesService,
  ) {}

  private readonly websiteOrders: DemoWebsiteOrder[] = [];

  async build(input: DemoHistoryInput): Promise<{
    events: number;
    failed: number;
    websiteOrders: DemoWebsiteOrder[];
  }> {
    this.websiteOrders.length = 0;
    const variants = await this.loadVariants(input);
    const events = this.plan(input, variants);
    const now = Date.now() - 15 * 60_000;
    const due = events
      .filter((e) => e.at.getTime() < now)
      .sort((a, b) => a.at.getTime() - b.at.getTime());

    // A step that fails is logged and skipped (and the steps that follow
    // from it find nothing to do): one bad step mustn't leave the demo
    // half-built at 3am.
    let failed = 0;
    for (const e of due) {
      await input.timeline.at(e.at, async () => {
        try {
          await e.run();
        } catch (err) {
          failed++;
          if (failed <= 5) {
            this.logger.warn(
              `Demo history: a step on ${e.at.toISOString()} failed: ${(err as Error).message}`,
            );
          }
        }
      });
    }
    this.logger.log(`Demo history: ${due.length} events, ${failed} failed`);
    return {
      events: due.length,
      failed,
      websiteOrders: [...this.websiteOrders],
    };
  }

  // ── The plan ───────────────────────────────────────────────────────────

  private plan(input: DemoHistoryInput, variants: Variant[]): HistoryEvent[] {
    const rng = seeded(20261115);
    const events: HistoryEvent[] = [];
    const add = (at: Date, run: () => Promise<void>) =>
      events.push({ at, run });
    const at = DemoTimeline.lagos;
    const people = input.customers.filter((c) => !c.companyName);
    const businesses = input.customers.filter((c) => c.companyName);

    const tillPool = variants.filter(
      (v) => !['Furniture', 'Home'].includes(v.category) || v.price <= 30000,
    );
    const onlinePool = variants;

    for (let d = HISTORY_DAYS; d >= 1; d--) {
      const weekday = at(d, 12).getUTCDay(); // 0 Sunday … 6 Saturday
      const sales =
        weekday === 6
          ? rng.int(5, 7)
          : weekday === 0
            ? rng.int(1, 3)
            : rng.int(2, 4);

      // Till sales at the Lekki shop, through the day.
      for (let i = 0; i < sales; i++) {
        const minutes =
          10 * 60 + 30 + Math.floor(((i + rng.next()) / sales) * 8 * 60);
        const customer = rng.chance(0.35) ? rng.pick(people) : null;
        const method = rng.pick([
          'pos_machine',
          'pos_machine',
          'cash',
          'bank_transfer',
        ] as const);
        const picks = rng.int(1, rng.chance(0.25) ? 3 : 2);
        const choices = Array.from({ length: picks }, () => rng.pick(tillPool));
        const discount = customer && rng.chance(0.15);
        add(at(d, 0, minutes), () =>
          this.tillSale(input, choices, method, customer, discount),
        );
      }

      // Instagram and WhatsApp orders, shipped from Ikeja.
      const online = weekday === 0 ? rng.int(0, 1) : rng.int(0, 2);
      for (let i = 0; i < online; i++) {
        const placed = at(d, rng.int(8, 21), rng.int(0, 59));
        const customer = rng.pick(people);
        const channel = rng.pick([
          'instagram',
          'instagram',
          'whatsapp',
          'whatsapp',
          'manual',
        ] as const);
        const choices = Array.from({ length: rng.int(1, 2) }, () =>
          rng.pick(onlinePool),
        );
        const paidAfterHours = rng.int(1, 20);
        this.onlineOrder(add, input, {
          placed,
          customer,
          channel,
          choices,
          paid: new Date(placed.getTime() + paidAfterHours * 3_600_000),
          shipped: at(
            d - 1 - (paidAfterHours > 12 ? 1 : 0),
            rng.int(10, 15),
            rng.int(0, 59),
          ),
        });
      }
    }

    this.quoteStories(add, input, variants, people, businesses);
    this.moneyStories(add, input, variants, people);
    this.expenseStories(add, input);
    this.websiteStories(add, input, variants, people, rng);
    this.dealStories(add, input, variants, people);
    this.transferStories(add, input, variants, rng);
    this.marketingStories(add, input, variants);
    this.tourStories(add, input, variants, people);
    return events;
  }

  /** An order from the order page: made, paid, then shipped. */
  private onlineOrder(
    add: (at: Date, run: () => Promise<void>) => void,
    input: DemoHistoryInput,
    o: {
      placed: Date;
      customer: DemoCustomerRef;
      channel: 'instagram' | 'whatsapp' | 'manual';
      choices: Variant[];
      paid: Date | null;
      shipped: Date | null;
      deposit?: number;
    },
  ) {
    const state: { orderId?: string } = {};
    add(o.placed, async () => {
      // Made to order: a deposit doesn't need spare stock.
      const lines = await this.available(
        input,
        o.choices,
        input.ctx.ikejaId,
        o.deposit ? 0 : 2,
      );
      if (!lines.length) return;
      state.orderId = await this.createOrder(
        input,
        o.customer,
        o.channel,
        lines,
      );
    });
    if (o.paid) {
      add(o.paid, async () => {
        if (!state.orderId) return;
        await this.pay(input, state.orderId, { share: o.deposit });
      });
    }
    if (o.paid && o.shipped && !o.deposit) {
      add(o.shipped, async () => {
        if (!state.orderId) return;
        await this.ordersService.fulfillOrder(
          input.ctx.companyId,
          state.orderId,
          input.team.manager,
        );
      });
    }
  }

  private quoteStories(
    add: (at: Date, run: () => Promise<void>) => void,
    input: DemoHistoryInput,
    variants: Variant[],
    people: DemoCustomerRef[],
    businesses: DemoCustomerRef[],
  ) {
    const at = DemoTimeline.lagos;
    const find = (product: string, title?: string) =>
      variants.find(
        (v) =>
          v.product === product && (!title || (v.title ?? '').includes(title)),
      );
    const hotel = businesses[0];
    const designer = businesses[1] ?? businesses[0];
    const v = (
      product: string,
      title: string | undefined,
      quantity: number,
    ) => {
      const found = find(product, title);
      return found ? [{ variant: found, quantity }] : [];
    };

    type QuoteStory = {
      customer: DemoCustomerRef;
      channel: 'whatsapp' | 'instagram' | 'manual';
      items: { variant: Variant; quantity: number }[];
      /** The deal it belongs to on the Follow-ups board, if any. */
      deal?: { title: string; source: DealSource };
      /** Calls, visits and messages logged on that deal's timeline. */
      activities?: {
        at: Date;
        type: 'call' | 'visit' | 'whatsapp' | 'note';
        body: string;
      }[];
      created: Date;
      inProgress?: Date;
      /** Emailed to the customer, which moves its deal to Quote sent. */
      sent?: Date;
      discountPercent?: number;
      converted?: Date;
      paid?: Date;
      deposit?: number;
      balance?: Date;
      shipped?: Date;
      archived?: Date;
    };
    const stories: QuoteStory[] = [
      {
        customer: hotel,
        channel: 'manual',
        items: [
          ...v('Ìtura Cotton Towel', 'Bath sheet', 12),
          ...v('Woven Throw Blanket', undefined, 6),
          ...v('Patterned Cushion Cover', undefined, 10),
        ],
        deal: {
          title: 'Coral Lane Suites: towels and throws for 12 rooms',
          source: 'referral',
        },
        created: at(34, 11, 20),
        inProgress: at(33, 14, 30),
        discountPercent: 10,
        sent: at(33, 15, 0),
        converted: at(31, 10, 40),
        paid: at(30, 14, 15),
        shipped: at(29, 11, 0),
      },
      {
        customer: designer,
        channel: 'whatsapp',
        items: [
          ...v('Accent Armchair', 'Mustard', 2),
          ...v('Wooden Coffee Table', undefined, 1),
          ...v('Round Side Table', undefined, 2),
        ],
        deal: {
          title: 'Ìmọ́lẹ̀ Interiors: Ikoyi apartment furniture',
          source: 'instagram',
        },
        created: at(26, 12, 30),
        inProgress: at(25, 9, 45),
        sent: at(25, 10, 0),
        converted: at(22, 16, 10),
        paid: at(22, 17, 0),
        deposit: 0.5,
        balance: at(12, 11, 30),
        shipped: at(11, 10, 15),
      },
      {
        customer: people[3] ?? people[0],
        channel: 'whatsapp',
        items: [
          ...v('Ankara Mermaid Gown', 'M', 1),
          ...v('Aso-Oke Gele', 'Ruby', 2),
          ...v('Ankara Clutch', undefined, 1),
        ],
        deal: { title: 'Wedding outfits for Zainab', source: 'whatsapp' },
        created: at(19, 18, 40),
        sent: at(19, 19, 0),
        converted: at(17, 10, 5),
        paid: at(17, 13, 30),
        shipped: at(16, 11, 45),
      },
      {
        customer: hotel,
        channel: 'manual',
        items: [
          ...v('Cotton Sateen Duvet Cover Set', 'King', 8),
          ...v('Duvet Insert', 'King', 8),
        ],
        deal: {
          title: 'Coral Lane Suites: duvets for the new wing',
          source: 'returning',
        },
        // The "Win bigger orders" tour reads this timeline.
        activities: [
          {
            at: at(12, 10, 20),
            type: 'call',
            body: 'Adaeze called: the new wing opens next month with 8 king rooms. Wants sateen to match the main building.',
          },
          {
            at: at(11, 15, 30),
            type: 'visit',
            body: 'Took samples to the site. They chose the white sateen and asked for a price on all 8 rooms.',
          },
          {
            at: at(11, 16, 50),
            type: 'whatsapp',
            body: 'Sent Adaeze the quote with 12% off for the 8 rooms.',
          },
          {
            at: at(4, 11, 15),
            type: 'call',
            body: 'Waiting on the owner to sign off. Adaeze says by the end of the month.',
          },
        ],
        created: at(12, 10, 0),
        inProgress: at(11, 16, 20),
        discountPercent: 12,
        sent: at(11, 16, 40),
      },
      {
        customer: people[8] ?? people[0],
        channel: 'instagram',
        items: [
          ...v('Agbada', 'XL', 1),
          ...v('Senator Kaftan', 'Charcoal / XL', 2),
          ...v('Kufi Cap', undefined, 3),
        ],
        deal: {
          title: "Agbada and kaftans for a groom's party",
          source: 'instagram',
        },
        created: at(6, 19, 10),
        inProgress: at(5, 11, 0),
        sent: at(5, 11, 15),
      },
      {
        customer: designer,
        channel: 'whatsapp',
        items: [...v('Accent Armchair', 'Forest', 4)],
        deal: {
          title: 'Ìmọ́lẹ̀ Interiors: armchairs for a showroom',
          source: 'returning',
        },
        created: at(3, 14, 25),
      },
      // Accepted last week with half paid up front, the balance still due:
      // what the "Win bigger orders" tour ends on (docs/demo/tours.md).
      {
        customer: designer,
        channel: 'whatsapp',
        items: [
          ...v('Accent Armchair', 'Denim Blue', 2),
          ...v('Woven Bench', undefined, 1),
          ...v('Patterned Cushion Cover', undefined, 4),
        ],
        deal: {
          title: 'Ìmọ́lẹ̀ Interiors: Lekki show flat',
          source: 'returning',
        },
        created: at(10, 11, 30),
        inProgress: at(9, 15, 0),
        sent: at(9, 15, 20),
        converted: at(6, 12, 10),
        paid: at(6, 14, 40),
        deposit: 0.5,
      },
      {
        customer: people[12] ?? people[0],
        channel: 'instagram',
        items: [
          ...v('Satin Pyjama Set', 'M', 3),
          ...v('Waffle Robe', undefined, 3),
        ],
        deal: { title: 'Pyjama sets for a bridal shower', source: 'instagram' },
        created: at(2, 20, 5),
      },
      {
        customer: people[5] ?? people[0],
        channel: 'whatsapp',
        items: [...v('Kente Print Jacket', 'L', 1)],
        created: at(40, 13, 0),
        archived: at(30, 9, 0),
      },
    ];

    for (const q of stories) {
      if (!q.items.length) continue;
      const state: {
        quoteId?: string;
        orderId?: string;
        paid?: number;
        dealId?: string;
      } = {};
      add(q.created, async () => {
        const dealId = q.deal
          ? await this.openDeal(input, {
              customerId: q.customer.id,
              title: q.deal.title,
              source: q.deal.source,
            })
          : null;
        const created = (await this.quotes.create(
          input.ctx.companyId,
          {
            storeId: input.ctx.storeId,
            customerId: q.customer.id,
            customerEmail: q.customer.email,
            customerName: q.customer.name,
            channel: q.channel,
            status: 'new',
            ...(dealId ? { dealId } : {}),
            items: q.items.map((i) => ({
              productId: i.variant.productId,
              variantId: i.variant.id,
              name: i.variant.product,
              variantLabel: i.variant.title ?? undefined,
              quantity: i.quantity,
            })),
          },
          input.team.manager,
        )) as { id: string };
        state.quoteId = created.id;
        state.dealId = dealId ?? undefined;
      });
      for (const a of q.activities ?? []) {
        add(a.at, async () => {
          if (!state.dealId) return;
          await this.dealActivities.create(input.team.manager, state.dealId, {
            type: a.type,
            body: a.body,
          });
        });
      }
      if (q.inProgress) {
        add(q.inProgress, async () => {
          if (!state.quoteId) return;
          await this.quotes.update(
            input.ctx.companyId,
            state.quoteId,
            { status: 'in_progress' },
            input.team.manager,
          );
          if (q.discountPercent) {
            await this.quotes.updateQuotePricing(
              input.ctx.companyId,
              state.quoteId,
              { discountPercent: q.discountPercent },
              input.team.manager,
            );
          }
        });
      }
      if (q.sent) {
        add(q.sent, async () => {
          if (!state.quoteId) return;
          try {
            await this.quoteSend.sendToCustomer(
              input.ctx.companyId,
              state.quoteId,
              {
                message:
                  'Thank you for asking. Here is your quote; reply on WhatsApp with any changes.',
              },
              input.team.manager,
            );
          } catch (err) {
            // Sending makes and uploads the PDF; without storage (a local
            // run) it can't, and the deal just stays where it is.
            this.logger.warn(
              `Demo history: quote not sent: ${(err as Error).message}`,
            );
          }
        });
      }
      if (q.archived) {
        add(q.archived, async () => {
          if (!state.quoteId) return;
          await this.quotes.update(
            input.ctx.companyId,
            state.quoteId,
            { status: 'archived' },
            input.team.manager,
          );
        });
      }
      if (q.converted) {
        add(q.converted, async () => {
          if (!state.quoteId) return;
          const { orderId } = await this.quotes.convertToManualOrder(
            input.ctx.companyId,
            state.quoteId,
            {
              originInventoryLocationId: input.ctx.ikejaId,
              currency: 'NGN',
              channel: q.channel,
              customerId: q.customer.id,
              skipDraft: true,
            },
            input.team.manager,
          );
          state.orderId = orderId;
        });
      }
      if (q.paid) {
        add(q.paid, async () => {
          if (!state.orderId) return;
          state.paid = await this.pay(input, state.orderId, {
            share: q.deposit,
          });
        });
      }
      if (q.balance) {
        add(q.balance, async () => {
          if (!state.orderId) return;
          await this.pay(input, state.orderId, { already: state.paid });
        });
      }
      if (q.shipped) {
        add(q.shipped, async () => {
          if (!state.orderId) return;
          await this.ordersService.fulfillOrder(
            input.ctx.companyId,
            state.orderId,
            input.team.manager,
          );
        });
      }
    }
  }

  /** Deposits on made-to-order furniture, and invoices still unpaid. */
  private moneyStories(
    add: (at: Date, run: () => Promise<void>) => void,
    input: DemoHistoryInput,
    variants: Variant[],
    people: DemoCustomerRef[],
  ) {
    const at = DemoTimeline.lagos;
    const byProduct = (name: string) =>
      variants.filter((v) => v.product === name);

    // Furniture with half paid up front, waiting to be made.
    for (const [d, product, who] of [
      [8, 'Wooden Coffee Table', 1],
      [4, 'Accent Armchair', 14],
    ] as const) {
      const choices = byProduct(product).slice(0, 1);
      if (!choices.length) continue;
      this.onlineOrder(add, input, {
        placed: at(d, 15, 30),
        customer: people[who % people.length],
        channel: 'whatsapp',
        choices,
        paid: at(d, 17, 10),
        shipped: null,
        deposit: 0.5,
      });
    }

    // Invoices sent and not yet paid: two overdue, one due soon.
    for (const [d, who, product] of [
      [20, 9, 'Linen Band-Collar Shirt'],
      [10, 15, 'Ankara Two-Piece Set'],
      [4, 20, 'Pleated Maxi Skirt'],
    ] as const) {
      const choices = byProduct(product).slice(0, 2);
      if (!choices.length) continue;
      add(at(d, 11, 0), async () => {
        const lines = await this.available(input, choices, input.ctx.ikejaId);
        if (!lines.length) return;
        const orderId = await this.createOrder(
          input,
          people[who % people.length],
          'whatsapp',
          lines,
        );
        await this.issueInvoiceFor(input, orderId);
      });
    }
  }

  /**
   * What the demo tours walk through (docs/demo/tours.md). A tour saves
   * nothing: it shows each step on a record already in that state, found
   * by the customer's name. Visitors can still move a record on by hand
   * before the night's rebuild, so each named one has spares in the same
   * state for the tour to fall back on.
   */
  private tourStories(
    add: (at: Date, run: () => Promise<void>) => void,
    input: DemoHistoryInput,
    variants: Variant[],
    people: DemoCustomerRef[],
  ) {
    const at = DemoTimeline.lagos;
    const person = (firstName: string) =>
      people.find((c) => c.firstName === firstName);
    const sized = (product: string, size: string) =>
      variants.find(
        (v) =>
          v.product === product &&
          (v.title ?? '').split(/\s*\/\s*/).includes(size),
      );
    // Minutes before this build, so "today" is today whenever it runs.
    const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000);

    // From WhatsApp to paid: Chiamaka's order waiting for payment, its
    // invoice issued, and three more like it.
    for (const [firstName, minutes] of [
      ['Chiamaka', 40],
      ['Folake', 55],
      ['Tolu', 70],
      ['Ngozi', 85],
    ] as const) {
      const customer = person(firstName);
      const choices = [
        sized('Adire Wrap Dress', 'M'),
        sized('Satin Pyjama Set', 'M'),
      ].filter((v): v is Variant => !!v);
      if (!customer || !choices.length) continue;
      add(ago(minutes), async () => {
        const lines = await this.available(input, choices, input.ctx.ikejaId);
        if (!lines.length) return;
        const orderId = await this.createOrder(
          input,
          customer,
          'whatsapp',
          lines,
        );
        await this.issueInvoiceFor(input, orderId);
      });
    }

    // ... and Emeka's from yesterday, paid by transfer and sent from
    // Ikeja, with Kunle's as its spare.
    for (const [firstName, hour] of [
      ['Emeka', 10],
      ['Kunle', 12],
    ] as const) {
      const customer = person(firstName);
      const choices = [
        sized('Adire Wrap Dress', 'L'),
        sized('Satin Pyjama Set', 'S'),
      ].filter((v): v is Variant => !!v);
      if (!customer || !choices.length) continue;
      this.onlineOrder(add, input, {
        placed: at(1, hour, 20),
        customer,
        channel: 'whatsapp',
        choices,
        paid: at(1, hour + 1, 5),
        shipped: at(1, hour + 4, 30),
      });
    }

    // Your own website: website orders paid by bank transfer, waiting for
    // the merchant to confirm the money arrived. Zainab's from Abuja, and
    // two more like it.
    for (const [firstName, minutes] of [
      ['Zainab', 50],
      ['Amina', 65],
      ['Ifeanyi', 80],
    ] as const) {
      const customer = person(firstName);
      const choices = [
        sized('Ankara Puff-Sleeve Midi Dress', 'M'),
        variants.find((v) => v.product === 'Aso-Oke Gele'),
      ].filter((v): v is Variant => !!v);
      if (!customer || !choices.length) continue;
      add(ago(minutes), async () => {
        await this.websiteOrder(input, customer, true, choices, ago(minutes));
      });
    }

    // ... and carts left at checkout today, which the abandoned-cart
    // sweep would have marked an hour after their last change. Halima's,
    // and Seun's as its spare. No reminder is sent: the demo sends no email.
    for (const [firstName, minutes] of [
      ['Halima', 140],
      ['Seun', 260],
    ] as const) {
      const customer = person(firstName);
      const choices = [
        sized('Adire Wrap Dress', 'S'),
        variants.find((v) => v.product === 'Ankara Clutch'),
      ].filter((v): v is Variant => !!v);
      if (!customer || !choices.length) continue;
      const state: { cartId?: string } = {};
      add(ago(minutes), async () => {
        const lines = await this.available(input, choices, input.ctx.ikejaId);
        if (!lines.length) return;
        const cart = await this.createCart(input, customer.id);
        for (const line of lines) {
          const v = choices.find((c) => c.id === line.variantId)!;
          await this.carts.addItem(
            input.ctx.companyId,
            input.ctx.storeId,
            cart.id,
            {
              productId: v.productId,
              variantId: v.id,
              quantity: line.quantity,
              slug: v.slug,
            },
          );
        }
        state.cartId = cart.id;
      });
      add(ago(minutes - 65), async () => {
        if (!state.cartId) return;
        await this.db
          .update(carts)
          .set({ status: 'abandoned', abandonedAt: new Date() })
          .where(
            and(
              eq(carts.companyId, input.ctx.companyId),
              eq(carts.id, state.cartId),
            ),
          );
      });
    }
  }

  private expenseStories(
    add: (at: Date, run: () => Promise<void>) => void,
    input: DemoHistoryInput,
  ) {
    const at = DemoTimeline.lagos;
    const spend = (
      d: number,
      category: string,
      amount: number,
      note: string,
      covers?: [number, number],
    ) =>
      add(at(d, 9, 30), async () => {
        const categoryId = input.expenseCategories.get(category);
        if (!categoryId) return;
        const today = new Date().toISOString().slice(0, 10);
        const day = (offset: number) =>
          new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
        await this.expenses.create(
          input.ctx.companyId,
          {
            storeId: input.ctx.storeId,
            spentAt: today,
            amount: String(amount),
            currency: 'NGN',
            categoryId,
            note,
            ...(covers
              ? { coversFrom: day(covers[0]), coversTo: day(covers[1]) }
              : {}),
          },
          input.team.accountant,
        );
      });

    spend(62, 'Rent', 1_250_000, 'Lekki shop rent, next month', [1, 30]);
    spend(32, 'Rent', 1_250_000, 'Lekki shop rent, next month', [1, 30]);
    spend(2, 'Rent', 1_250_000, 'Lekki shop rent, next month', [1, 30]);
    spend(65, 'Salaries', 1_480_000, 'Team salaries');
    spend(35, 'Salaries', 1_480_000, 'Team salaries');
    spend(5, 'Salaries', 1_480_000, 'Team salaries');
    for (const d of [54, 47, 40, 33, 26, 19, 12, 5]) {
      spend(d, 'Delivery', 85_000 + (d % 3) * 7_500, 'Dispatch riders, weekly');
    }
    for (const d of [60, 49, 38, 27, 16, 6]) {
      spend(d, 'Fuel and power', 120_000, 'Diesel for the shop generator');
    }
    spend(44, 'Marketing', 200_000, 'Instagram ads: launch week');
    spend(29, 'Marketing', 250_000, 'Instagram ads: new season');
    spend(14, 'Marketing', 180_000, 'Instagram ads: wedding season');
    spend(51, 'Packaging', 120_000, 'Branded bags, boxes and tissue');
    spend(21, 'Packaging', 95_000, 'Branded bags and tissue');
  }

  /**
   * Orders placed on the website: a cart, a checkout, a bank transfer,
   * confirmed by the shop a few hours later, shipped the next day.
   */
  private websiteStories(
    add: (at: Date, run: () => Promise<void>) => void,
    input: DemoHistoryInput,
    variants: Variant[],
    people: DemoCustomerRef[],
    rng: ReturnType<typeof seeded>,
  ) {
    const at = DemoTimeline.lagos;
    const pool = variants.filter((v) => v.category !== 'Furniture');
    let guests = 0;
    for (let d = HISTORY_DAYS; d >= 1; d--) {
      const weekday = at(d, 12).getUTCDay();
      const count =
        weekday === 0 || weekday === 6 ? rng.int(1, 2) : rng.int(0, 2);
      for (let i = 0; i < count; i++) {
        const placed = at(d, rng.int(9, 22), rng.int(0, 59));
        const known = rng.chance(0.6);
        const customer = known ? rng.pick(people) : guest(++guests, rng);
        // New shoppers often use the welcome code; regulars used the
        // owambe-season code while it ran (ITURA15, days 20 to 7).
        const code = !known
          ? rng.chance(0.4)
            ? 'WELCOME10'
            : null
          : d <= 20 && d >= 7 && rng.chance(0.35)
            ? 'ITURA15'
            : null;
        const choices = Array.from({ length: rng.int(1, 3) }, () =>
          rng.pick(pool),
        );
        const state: { orderId?: string; paymentId?: string } = {};
        add(placed, async () => {
          const placedOrder = await this.websiteOrder(
            input,
            customer,
            known,
            choices,
            placed,
            code,
          );
          if (placedOrder) Object.assign(state, placedOrder);
        });
        add(
          new Date(placed.getTime() + rng.int(1, 6) * 3_600_000),
          async () => {
            if (!state.paymentId) return;
            await this.payments.finalizePendingOrderBankTransferPayment(
              { paymentId: state.paymentId, reference: null },
              input.ctx.companyId,
              input.team.manager.id,
            );
          },
        );
        add(at(d - 1, rng.int(10, 16), rng.int(0, 59)), async () => {
          if (!state.orderId || !state.paymentId) return;
          await this.ordersService.fulfillOrder(
            input.ctx.companyId,
            state.orderId,
            input.team.manager,
          );
        });
      }
    }
  }

  /** Deals still being worked on, not quoted yet. */
  private dealStories(
    add: (at: Date, run: () => Promise<void>) => void,
    input: DemoHistoryInput,
    variants: Variant[],
    people: DemoCustomerRef[],
  ) {
    if (!input.pipeline) return;
    const at = DemoTimeline.lagos;
    const stage = (name: string) =>
      input.pipeline?.stages.find((s) => s.name === name)?.id ?? null;
    const first = (product: string) =>
      variants.find((v) => v.product === product);
    const person = (first: string) =>
      people.find((p) => p.firstName === first) ?? people[0];

    const stories: {
      when: Date;
      customer: DemoCustomerRef;
      title: string;
      source: DealSource;
      stage: string | null;
      products: { variant: Variant | undefined; quantity: number }[];
    }[] = [
      {
        when: at(9, 12, 15),
        customer: person('Sade'),
        title: 'Staff uniforms for a Lekki spa',
        source: 'referral',
        stage: stage('Consultation'),
        products: [{ variant: first('Linen Shirt Dress'), quantity: 8 }],
      },
      {
        when: at(5, 17, 40),
        customer: person('Bukola'),
        title: 'Asoebi for a 12-person bridal party',
        source: 'whatsapp',
        stage: null,
        products: [{ variant: first('Ankara Mermaid Gown'), quantity: 12 }],
      },
      {
        when: at(1, 10, 20),
        customer: person('Kunle'),
        title: 'End-of-year gifts for a law firm',
        source: 'website',
        stage: null,
        products: [{ variant: first('Tie-Dye Silk Scarf'), quantity: 20 }],
      },
    ];
    for (const d of stories) {
      add(d.when, async () => {
        await this.openDeal(input, {
          customerId: d.customer.id,
          title: d.title,
          source: d.source,
          stageId: d.stage,
          products: d.products
            .filter((p) => p.variant)
            .map((p) => ({ variantId: p.variant!.id, quantity: p.quantity })),
        });
      });
    }
  }

  /**
   * Stock moving between the two locations: a weekly restock of the shop
   * from the warehouse (made and sent by Ifeoma, received by Ada), one on
   * the road since yesterday, and a request from the shop.
   */
  private transferStories(
    add: (at: Date, run: () => Promise<void>) => void,
    input: DemoHistoryInput,
    variants: Variant[],
    rng: ReturnType<typeof seeded>,
  ) {
    const at = DemoTimeline.lagos;
    const { companyId, ikejaId, lekkiId } = input.ctx;
    const stock = { user: input.team.stock };
    const shop = { user: input.team.cashier };
    const shelf = variants.filter(
      (v) => !['Furniture', 'Home'].includes(v.category),
    );

    for (const d of [56, 49, 42, 35, 28, 21, 14, 7]) {
      const picks = Array.from({ length: 8 }, () => rng.pick(shelf));
      const state: { id?: string; items?: Line[] } = {};
      add(at(d, 9, 15), async () => {
        const lines = await this.available(input, picks, ikejaId, 6);
        if (lines.length < 3) return;
        const items = lines.map((l) => ({
          productVariantId: l.variantId,
          quantity: 2 + (l.variantId.charCodeAt(0) % 2),
        }));
        const transfer = (await this.transfers.createTransfer(
          companyId,
          {
            fromLocationId: ikejaId,
            toLocationId: lekkiId,
            notes: 'Weekly restock for the Lekki shop',
            items,
          },
          input.team.stock,
        )) as { id: string };
        state.id = transfer.id;
        state.items = items.map((i) => ({
          variantId: i.productVariantId,
          quantity: i.quantity,
        }));
      });
      add(at(d, 11, 30), async () => {
        if (!state.id) return;
        await this.transfers.dispatchTransfer(companyId, state.id, {}, stock);
      });
      add(at(d, 16, 10), async () => {
        if (!state.id || !state.items) return;
        await this.transfers.receiveTransfer(
          companyId,
          state.id,
          {
            items: state.items.map((i) => ({
              productVariantId: i.variantId,
              received: i.quantity,
            })),
          },
          shop,
        );
      });
    }

    // On the road: ten Ankara puff-sleeve dresses, sent yesterday.
    const dresses = variants.filter(
      (v) => v.product === 'Ankara Puff-Sleeve Midi Dress',
    );
    const onTheRoad: { id?: string } = {};
    add(at(1, 13, 0), async () => {
      const lines = await this.available(input, dresses, ikejaId, 4);
      if (!lines.length) return;
      const transfer = (await this.transfers.createTransfer(
        companyId,
        {
          fromLocationId: ikejaId,
          toLocationId: lekkiId,
          notes: 'Puff-sleeve midis for the weekend window display',
          items: lines.map((l) => ({
            productVariantId: l.variantId,
            quantity: 2,
          })),
        },
        input.team.stock,
      )) as { id: string };
      onTheRoad.id = transfer.id;
    });
    add(at(1, 15, 20), async () => {
      if (!onTheRoad.id) return;
      await this.transfers.dispatchTransfer(companyId, onTheRoad.id, {}, stock);
    });

    // The shop asks for kaftans; the warehouse has said yes.
    const kaftans = variants.filter(
      (v) => v.product === 'Senator Kaftan' && /Charcoal/.test(v.title ?? ''),
    );
    const request: { id?: string } = {};
    add(at(2, 17, 45), async () => {
      const lines = await this.available(input, kaftans, ikejaId, 3);
      if (!lines.length) return;
      const transfer = (await this.transfers.requestTransfer(
        companyId,
        {
          fromLocationId: ikejaId,
          toLocationId: lekkiId,
          notes: 'Customers asking for charcoal kaftans for weddings',
          items: lines.map((l) => ({
            productVariantId: l.variantId,
            quantity: 2,
          })),
        },
        shop,
      )) as { id: string };
      request.id = transfer.id;
    });
    add(at(1, 9, 40), async () => {
      if (!request.id) return;
      await this.transfers.acceptRequest(companyId, request.id, {}, stock);
    });
  }

  /**
   * Marketing: the owambe-season code, two campaigns that went out (the
   * demo never sends email, so their results are recorded as they came
   * back), one scheduled, one being written; and the blog.
   */
  private marketingStories(
    add: (at: Date, run: () => Promise<void>) => void,
    input: DemoHistoryInput,
    variants: Variant[],
  ) {
    const at = DemoTimeline.lagos;
    const { companyId, storeId } = input.ctx;
    const site = `https://${DEMO_STORE_DOMAIN}`;
    const slugOf = (name: string) =>
      variants.find((v) => v.product === name)?.slug ?? '';
    const priceOf = (name: string) => {
      const v = variants.find((x) => x.product === name);
      return v ? `₦${v.price.toLocaleString('en-NG')}` : '';
    };
    const card = (name: string) => ({
      name,
      imageUrl: photoOf(name),
      price: priceOf(name),
    });
    // Customers who said yes to marketing (as set up in demo-setup).
    const audience = input.customers.filter((_, i) => (i + 1) % 3 !== 0).length;

    // The owambe-season code.
    add(at(21, 9, 0), async () => {
      await this.discountCodes.create(
        companyId,
        storeId,
        {
          code: 'ITURA15',
          description: 'Owambe season: 15% off',
          type: 'percentage',
          value: 15,
          usageLimitPerCustomer: 1,
          // Built now and moved back with this story (demo-timeline.ts):
          // live from day 21 until day 7.
          startsAt: new Date().toISOString(),
          endsAt: new Date(Date.now() + 14 * 86_400_000).toISOString(),
          isActive: true,
        },
        { id: input.owner.id },
      );
    });

    type Sent = { opens: number; clicks: number; unsubscribes: number };
    const campaign = (
      when: Date,
      dto: {
        templateType: 'new_arrival' | 'promotion' | 'newsletter';
        subject: string;
        previewText: string;
        content: Record<string, unknown>;
      },
      outcome: { sent?: Sent; scheduleInDays?: number },
    ) =>
      add(when, async () => {
        const created = (await this.campaigns.create(companyId, {
          storeId,
          templateType: dto.templateType,
          audienceType: 'all',
          subject: dto.subject,
          previewText: dto.previewText,
          contentJson: JSON.stringify(dto.content),
          channel: 'email',
        })) as { id: string };
        if (outcome.sent) {
          await this.campaigns.markSending(companyId, created.id);
          await this.campaigns.markSent(companyId, created.id, audience);
          const stats: [
            keyof Sent,
            'openCount' | 'clickCount' | 'unsubscribeCount',
          ][] = [
            ['opens', 'openCount'],
            ['clicks', 'clickCount'],
            ['unsubscribes', 'unsubscribeCount'],
          ];
          for (const [key, field] of stats) {
            for (let i = 0; i < outcome.sent[key]; i++) {
              await this.campaigns.incrementStat(created.id, field);
            }
          }
        } else if (outcome.scheduleInDays) {
          await this.campaigns.schedule(
            companyId,
            created.id,
            new Date(Date.now() + outcome.scheduleInDays * 86_400_000),
          );
        }
      });

    campaign(
      at(41, 18, 0),
      {
        templateType: 'new_arrival',
        subject: 'New in: the Ankara puff-sleeve midi',
        previewText: 'Bold fuchsia Ankara, cut in Lagos. Five sizes.',
        content: {
          heroImageUrl: photoOf('Ankara Puff-Sleeve Midi Dress'),
          productName: 'Ankara Puff-Sleeve Midi Dress',
          price: priceOf('Ankara Puff-Sleeve Midi Dress'),
          buttonText: 'Shop the dress',
          buttonUrl: `${site}/products/${slugOf('Ankara Puff-Sleeve Midi Dress')}`,
        },
      },
      { sent: { opens: 12, clicks: 5, unsubscribes: 1 } },
    );
    campaign(
      at(20, 10, 0),
      {
        templateType: 'promotion',
        subject: 'Owambe season: 15% off gele, clutches and beads',
        previewText: 'Use ITURA15 at checkout. Two weeks only.',
        content: {
          bannerText: '15% off for owambe season',
          saleDetails:
            'Use code ITURA15 on the website or show this email in the Lekki shop. One use per customer.',
          products: [
            card('Aso-Oke Gele'),
            card('Ankara Clutch'),
            card('Beaded Necklace'),
          ],
          expiryDate: at(7, 23, 59).toLocaleDateString('en-GB', {
            day: 'numeric',
            month: 'long',
            year: 'numeric',
          }),
          buttonUrl: `${site}/collections/accessories`,
        },
      },
      { sent: { opens: 14, clicks: 7, unsubscribes: 0 } },
    );
    campaign(
      at(3, 16, 30),
      {
        templateType: 'newsletter',
        subject: 'The linen edit: dressing for Lagos heat',
        previewText: 'Breathable linen for him and her, and how to wear it.',
        content: {
          body: '<p>December in Lagos is hot, busy and full of parties. Our linen pieces are cut loose, washed soft and made to keep you cool from the office to the evening.</p><p>This week: the band-collar shirt in three new colours, and the shirt dress that goes everywhere.</p>',
          featuredProductName: 'Linen Band-Collar Shirt',
          featuredProductImageUrl: photoOf('Linen Band-Collar Shirt'),
          ctaText: 'Shop linen',
          ctaUrl: `${site}/products/${slugOf('Linen Band-Collar Shirt')}`,
        },
      },
      { scheduleInDays: 5 },
    );
    campaign(
      at(1, 11, 15),
      {
        templateType: 'newsletter',
        subject: 'The Ìtura Christmas gift guide',
        previewText: 'Gifts for everyone on your list, wrapped in Lekki.',
        content: {
          body: '<p>Draft: gift ideas under ₦25,000, under ₦75,000, and the big ones.</p>',
          featuredProductName: 'The Wedding Guest Edit',
          featuredProductImageUrl: photoOf('Aso-Oke Gele'),
          ctaText: 'See the guide',
          ctaUrl: `${site}/blog`,
        },
      },
      {},
    );

    // The blog.
    const posts: {
      when: Date;
      title: string;
      slug: string;
      excerpt: string;
      cover: string;
      products: string[];
      featured?: boolean;
      html: string;
    }[] = [
      {
        when: at(50, 8, 30),
        title: 'How to tie a gele, the Ìtura way',
        slug: 'how-to-tie-a-gele-the-itura-way',
        excerpt:
          'Three styles, from a simple fan to a full owambe crown, and the aso-oke that holds its shape.',
        cover: 'Aso-Oke Gele',
        products: ['Aso-Oke Gele', 'Beaded Necklace'],
        html: '<p>A good gele starts with the right fabric. Aso-oke is stiff enough to hold a shape all evening, which is why our gele are woven in Iseyin and finished in Lagos.</p><h2>The simple fan</h2><p>Fold the gele in half lengthways, wrap it from the nape of the neck, cross at the front and tuck the ends. Open the pleats at the top into a fan.</p><h2>The side sweep</h2><p>Start off-centre, wrap twice and pull the top layer to one side. It suits a long earring and a bold lip.</p><h2>The owambe crown</h2><p>Pleat the full length before you start, wrap high and build the pleats upward. Pin underneath, never through.</p><p>Visit the Lekki shop and we will tie your first one with you.</p>',
      },
      {
        when: at(33, 9, 0),
        title: 'Caring for hand-dyed adire',
        slug: 'caring-for-hand-dyed-adire-itura',
        excerpt:
          'Indigo that lasts: how to wash, dry and store adire so the colour stays deep.',
        cover: 'Hand-Dyed Adire Fabric (per yard)',
        products: ['Hand-Dyed Adire Fabric (per yard)', 'Ankara Wrap Skirt'],
        html: '<p>Our adire is dyed by hand in Abeokuta with natural indigo. A little colour in the first washes is normal and a sign of real dye.</p><h2>Washing</h2><p>Wash cold, inside out, with a mild soap. Add a spoon of salt to the first wash to help set the colour.</p><h2>Drying</h2><p>Dry in the shade. The Lagos sun fades indigo faster than any washing machine.</p><h2>Storing</h2><p>Fold with tissue between layers and keep away from damp. Cedar blocks keep it fresh.</p>',
      },
      {
        when: at(9, 7, 45),
        title: 'Dressing for Lagos heat: a linen guide',
        slug: 'dressing-for-lagos-heat-itura-linen-guide',
        excerpt:
          'Why linen works in thirty-degree heat, and four ways to wear it from the office to the evening.',
        cover: 'Linen Trousers',
        products: [
          'Linen Trousers',
          'Linen Band-Collar Shirt',
          'Linen Shirt Dress',
        ],
        featured: true,
        html: '<p>Linen lets air through and dries fast, which is why it has been worn in hot places for thousands of years. It also creases, and that is part of its charm.</p><h2>For the office</h2><p>A band-collar shirt with tailored linen trousers in the same tone looks sharp without a jacket.</p><h2>For the weekend</h2><p>The shirt dress, sleeves rolled, with leather slides.</p><h2>For the evening</h2><p>Darker colours, a beaded necklace and a clutch. Linen goes further than you think.</p>',
      },
    ];
    for (const post of posts) {
      add(post.when, async () => {
        const cover = photoOf(post.cover);
        const productIds = [
          ...new Set(
            post.products
              .map(
                (name) => variants.find((v) => v.product === name)?.productId,
              )
              .filter((id): id is string => !!id),
          ),
        ];
        await this.blog.create(
          input.owner,
          {
            storeId,
            title: post.title,
            slug: post.slug,
            excerpt: post.excerpt,
            content: post.html,
            status: BlogPostStatus.PUBLISHED,
            isFeatured: !!post.featured,
            seoTitle: `${post.title} | Ìtura`,
            seoDescription: post.excerpt,
            ...(cover
              ? { coverImageUrl: cover, coverImageAltText: post.title }
              : {}),
            products: productIds.map((productId, i) => ({
              productId,
              sortOrder: i,
            })),
          },
          '',
        );
      });
    }
  }

  // ── The steps ──────────────────────────────────────────────────────────

  private async tillSale(
    input: DemoHistoryInput,
    choices: Variant[],
    method: 'cash' | 'pos_machine' | 'bank_transfer',
    customer: DemoCustomerRef | null,
    discount: boolean | null,
  ) {
    const lines = await this.available(input, choices, input.ctx.lekkiId);
    if (!lines.length) return;
    const total = lines.reduce(
      (sum, l) =>
        sum +
        (choices.find((c) => c.id === l.variantId)?.price ?? 0) * l.quantity,
      0,
    );
    await this.pos.checkout(
      input.ctx.companyId,
      {
        storeId: input.ctx.storeId,
        currency: 'NGN',
        originInventoryLocationId: input.ctx.lekkiId,
        applyVat: false,
        items: lines,
        customItems: [],
        discounts: discount
          ? [{ label: 'Loyal customer', amount: Math.round(total * 0.1) }]
          : [],
        paymentMethod: method,
        customerId: customer?.id ?? null,
        note: null,
      },
      input.team.cashier,
    );
  }

  private async createOrder(
    input: DemoHistoryInput,
    customer: DemoCustomerRef,
    channel: 'instagram' | 'whatsapp' | 'manual',
    lines: Line[],
  ): Promise<string> {
    const address = {
      customerAddressId: null,
      label: null,
      firstName: customer.firstName,
      lastName: customer.lastName,
      email: customer.email,
      phone: customer.phone,
      address1: customer.line1,
      address2: null,
      city: customer.city,
      state: customer.state,
      postalCode: null,
      country: 'Nigeria',
    };
    const order = (await this.manualOrders.createManualOrder(
      input.ctx.companyId,
      {
        storeId: input.ctx.storeId,
        customerId: customer.id,
        currency: 'NGN',
        channel,
        originInventoryLocationId: input.ctx.ikejaId,
        shippingAddress: address,
        billingAddress: address,
        items: lines,
      },
      input.team.manager,
    )) as { id: string };
    await this.manualOrders.submitForPayment(
      input.ctx.companyId,
      order.id,
      input.team.manager,
    );
    return order.id;
  }

  /**
   * Records a bank transfer: a share of the total (a deposit), or what's
   * left after `already`. Returns what it recorded, in naira.
   */
  private async pay(
    input: DemoHistoryInput,
    orderId: string,
    opts: { share?: number; already?: number } = {},
  ): Promise<number> {
    const [order] = await this.db
      .select({ total: orders.total })
      .from(orders)
      .where(
        and(eq(orders.companyId, input.ctx.companyId), eq(orders.id, orderId)),
      )
      .limit(1)
      .execute();
    if (!order) return 0;
    const total = Number(order.total ?? 0);
    const amount = opts.share
      ? Math.round(total * opts.share)
      : total - (opts.already ?? 0);
    if (amount <= 0) return 0;
    await this.ordersService.recordPayment(
      input.ctx.companyId,
      orderId,
      { amount, method: 'bank_transfer', reference: null, note: null },
      input.team.manager.id,
    );
    return amount;
  }

  private async issueInvoiceFor(input: DemoHistoryInput, orderId: string) {
    const [invoice] = await this.db
      .select({ id: invoices.id })
      .from(invoices)
      .where(
        and(
          eq(invoices.companyId, input.ctx.companyId),
          eq(invoices.orderId, orderId),
        ),
      )
      .limit(1)
      .execute();
    if (!invoice) return;
    await this.invoiceService.issueInvoice(
      invoice.id,
      {},
      input.ctx.companyId,
      input.team.manager.id,
      undefined,
      { autoSyncZoho: false },
    );
  }

  /** A deal on the Follow-ups board, owned by the manager. */
  private async openDeal(
    input: DemoHistoryInput,
    d: {
      customerId: string;
      title: string;
      source: DealSource;
      stageId?: string | null;
      products?: { variantId: string; quantity: number }[];
    },
  ): Promise<string | null> {
    if (!input.pipeline) return null;
    const created = await this.deals.create(
      {
        id: input.owner.id,
        companyId: input.ctx.companyId,
        permissions: input.owner.permissions,
      },
      {
        storeId: input.ctx.storeId,
        pipelineId: input.pipeline.id,
        customerId: d.customerId,
        title: d.title,
        source: d.source,
        ownerUserId: input.team.manager.id,
        ...(d.stageId ? { stageId: d.stageId } : {}),
        ...(d.products?.length ? { products: d.products } : {}),
      },
      input.owner,
    );
    return created.deal.id;
  }

  /**
   * A storefront cart. Two carts made in the same second get the same
   * token and the second is refused (carts_guest_token_uniq), so this
   * waits a second and tries once more.
   */
  private async createCart(
    input: DemoHistoryInput,
    customerId: string | null,
  ): Promise<{ id: string; guestToken?: string | null }> {
    const make = () =>
      this.carts.createCart(input.ctx.companyId, input.ctx.storeId, {
        currency: 'NGN',
        channel: 'online',
        ...(customerId ? { customerId } : {}),
      }) as Promise<{ id: string; guestToken?: string | null }>;
    try {
      return await make();
    } catch (err) {
      if (!String((err as Error).message).includes('carts_guest_token_uniq')) {
        throw err;
      }
      await new Promise((r) => setTimeout(r, 1100));
      return make();
    }
  }

  /** A website order through the storefront's own cart and checkout. */
  private async websiteOrder(
    input: DemoHistoryInput,
    customer: DemoCustomerRef,
    known: boolean,
    choices: Variant[],
    at: Date,
    code: string | null = null,
  ): Promise<{ orderId: string; paymentId?: string } | null> {
    const lines = await this.available(input, choices, input.ctx.ikejaId);
    if (!lines.length) return null;
    const { companyId, storeId } = input.ctx;

    const cart = await this.createCart(input, known ? customer.id : null);
    for (const line of lines) {
      const v = choices.find((c) => c.id === line.variantId)!;
      await this.carts.addItem(companyId, storeId, cart.id, {
        productId: v.productId,
        variantId: v.id,
        quantity: line.quantity,
        slug: v.slug,
      });
    }
    if (code) {
      try {
        await this.carts.applyDiscountCode(companyId, storeId, cart.id, code, {
          customerId: known ? customer.id : null,
          guestToken: cart.guestToken ?? null,
        });
      } catch {
        // Not eligible (a minimum not met, already used): they pay in full.
      }
    }
    const checkout = (await this.checkouts.createFromCart(
      companyId,
      storeId,
      cart.id,
      { channel: 'online', email: customer.email },
    )) as { id: string };
    const optionId =
      customer.state === 'Lagos'
        ? input.shippingOptions.lagos
        : input.shippingOptions.nationwide;
    await this.checkouts.setShipping(companyId, checkout.id, {
      deliveryMethodType: 'shipping',
      countryCode: 'NG',
      state: customer.state,
      ...(optionId ? { shippingOptionId: optionId } : {}),
      shippingAddress: {
        firstName: customer.firstName,
        lastName: customer.lastName,
        address1: customer.line1,
        address2: '',
        city: customer.city,
        state: customer.state,
        postalCode: '',
        phone: customer.phone,
        country: 'NG',
        email: customer.email,
      },
    });
    const order = (await this.checkouts.complete(companyId, checkout.id, {
      paymentMethodType: 'bank_transfer',
      // The storefront sends no provider for a bank transfer.
      paymentProvider: undefined as unknown as string,
      customerName: `${customer.firstName} ${customer.lastName}`,
      customerPhone: customer.phone,
    })) as { id: string; payment?: { id: string } | null };

    this.websiteOrders.push({
      at,
      cartId: cart.id,
      checkoutId: checkout.id,
      orderId: order.id,
      state: customer.state,
      city: customer.city,
      pages: lines.map((l) => {
        const v = choices.find((c) => c.id === l.variantId)!;
        return { path: `/products/${v.slug}`, title: `${v.product} | Ìtura` };
      }),
    });
    return { orderId: order.id, paymentId: order.payment?.id };
  }

  /** The chosen variants that are in stock there, never a staged one. */
  private async available(
    input: DemoHistoryInput,
    choices: Variant[],
    locationId: string,
    keepBack = 2,
  ): Promise<Line[]> {
    const lines: Line[] = [];
    for (const v of choices) {
      if (input.staged.has(v.id) || lines.some((l) => l.variantId === v.id))
        continue;
      const [row] = await this.db
        .select({ available: inventoryItems.available })
        .from(inventoryItems)
        .where(
          and(
            eq(inventoryItems.companyId, input.ctx.companyId),
            eq(inventoryItems.productVariantId, v.id),
            eq(inventoryItems.locationId, locationId),
          ),
        )
        .limit(1)
        .execute();
      // Keep some back, so the shelves never empty by accident.
      if (Number(row?.available ?? 0) > keepBack) {
        lines.push({ variantId: v.id, quantity: 1 });
      }
    }
    return lines;
  }

  private async loadVariants(input: DemoHistoryInput): Promise<Variant[]> {
    const rows = await this.db
      .select({
        id: productVariants.id,
        productId: productVariants.productId,
        product: products.name,
        slug: products.slug,
        title: productVariants.title,
        price: productVariants.regularPrice,
      })
      .from(productVariants)
      .innerJoin(products, eq(products.id, productVariants.productId))
      .where(eq(productVariants.companyId, input.ctx.companyId))
      .execute();
    return rows.map((r) => ({
      ...r,
      category: input.categoryOf.get(r.productId) ?? '',
      price: Number(r.price ?? 0),
    }));
  }
}
