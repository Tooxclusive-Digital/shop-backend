// src/infrastructure/drizzle/schema/pipeline/pipeline.schema.ts
import {
  pgTable,
  uuid,
  varchar,
  text,
  integer,
  bigint,
  boolean,
  date,
  jsonb,
  timestamp,
  index,
  uniqueIndex,
  unique,
  foreignKey,
  primaryKey,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { defaultId } from 'src/infrastructure/drizzle/id';
import { companies } from '../companies/companies.schema';
import { stores } from '../commerce/stores/stores.schema';
import { users } from '../iam/users.schema';
import { customers } from '../customers/customers.schema';
import { products } from '../catalogs/products.schema';
import { productVariants } from '../catalogs/variants.schema';
import {
  dealActivityTypeEnum,
  dealLostReasonEnum,
  dealOnHoldReasonEnum,
  dealSourceEnum,
  pipelineStageTriggerEnum,
  pipelineStageTypeEnum,
} from '../enum.schema';

/** A follow-up a won stage schedules, e.g. { days: 60, title: 'Restock check' }. */
export type AfterWonFollowUp = { days: number; title: string };

/** An uploaded file on a timeline entry. The key, never a URL: reads sign it. */
export type DealAttachment = {
  key: string;
  name: string;
  size: number;
  contentType: string;
};

/**
 * A board of stages within a store: "Retail", "Hotels and corporate".
 *
 * A store has one or more; the first is made from the template picked on
 * first open. Each starts from a template (or a copy of another of the
 * store's pipelines) and is the merchant's to change after that. The
 * template is kept so support can see where its stages came from.
 * Archived rather than deleted, like stages.
 */
export const pipelines = pgTable(
  'pipelines',
  {
    id: uuid('id').primaryKey().$defaultFn(defaultId),

    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),

    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'cascade' }),

    name: varchar('name', { length: 60 }).notNull(),
    templateKey: varchar('template_key', { length: 40 }).notNull(),
    position: integer('position').notNull().default(0),

    // Where the store's website enquiries and quote requests open deals:
    // one pipeline per store at most, the first by default. Leads go to
    // the owner named here, or nobody, for a manager to hand out.
    websiteLeads: boolean('website_leads').notNull().default(false),
    leadOwnerUserId: uuid('lead_owner_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),

    archivedAt: timestamp('archived_at', { withTimezone: true }),

    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index('pipelines_store_position_idx').on(t.storeId, t.position),
    uniqueIndex('pipelines_store_website_leads_uq')
      .on(t.storeId)
      .where(sql`${t.websiteLeads} AND ${t.archivedAt} IS NULL`),
    // Target of stages' (store_id, pipeline_id) foreign key, which stops
    // a stage sitting in another store's pipeline.
    unique('pipelines_store_id_uq').on(t.storeId, t.id),
    uniqueIndex('pipelines_store_name_uq')
      .on(t.storeId, sql`lower(${t.name})`)
      .where(sql`${t.archivedAt} IS NULL`),
  ],
);

/**
 * A pipeline's stages.
 *
 * Archived rather than deleted: a closed deal keeps pointing at the stage
 * it closed in, reports still need its name, and a removed stage can be
 * restored.
 */
export const pipelineStages = pgTable(
  'pipeline_stages',
  {
    id: uuid('id').primaryKey().$defaultFn(defaultId),

    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),

    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'cascade' }),

    pipelineId: uuid('pipeline_id').notNull(),

    name: varchar('name', { length: 60 }).notNull(),
    position: integer('position').notNull(),
    type: pipelineStageTypeEnum('type').notNull(),
    trigger: pipelineStageTriggerEnum('trigger'),

    // The next follow-up a deal gets on moving in, when the person moving
    // it doesn't pick one: a number of days, or the deal's needed-by date
    // (days is then the fallback for a deal without one). An on-hold
    // stage takes its days from the reason instead.
    followUpDays: integer('follow_up_days'),
    followUpOnNeededBy: boolean('follow_up_on_needed_by')
      .notNull()
      .default(false),

    // Whole percent, for the weighted pipeline total.
    winProbability: integer('win_probability').notNull().default(0),

    // No longer read or written: won deals get no follow-ups of their own.
    afterWonFollowUps: jsonb('after_won_follow_ups')
      .$type<AfterWonFollowUp[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),

    archivedAt: timestamp('archived_at', { withTimezone: true }),
    // Who removed it, for the "removed stages" list in Settings.
    archivedByUserId: uuid('archived_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),

    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index('pipeline_stages_pipeline_position_idx').on(t.pipelineId, t.position),
    foreignKey({
      name: 'pipeline_stages_store_pipeline_fk',
      columns: [t.storeId, t.pipelineId],
      foreignColumns: [pipelines.storeId, pipelines.id],
    }),
    // Targets of deals' (store_id, stage_id) and (pipeline_id, stage_id)
    // foreign keys, which stop a deal sitting in another store's or
    // another pipeline's stage.
    unique('pipeline_stages_store_id_uq').on(t.storeId, t.id),
    unique('pipeline_stages_pipeline_id_uq').on(t.pipelineId, t.id),
  ],
);

/**
 * One opportunity with one customer: "Cedar Court Hotel, lobby refit".
 *
 * The customer's name, phone and email are the deal's contact details;
 * the deal doesn't copy them.
 */
export const deals = pgTable(
  'deals',
  {
    id: uuid('id').primaryKey().$defaultFn(defaultId),

    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),

    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'cascade' }),

    customerId: uuid('customer_id')
      .notNull()
      .references(() => customers.id, { onDelete: 'cascade' }),

    pipelineId: uuid('pipeline_id').notNull(),
    stageId: uuid('stage_id').notNull(),

    title: varchar('title', { length: 160 }).notNull(),
    productInterest: text('product_interest'),

    // True minor units (kobo for NGN). Several older *_minor columns hold
    // naira; this one doesn't. bigint because ₦21.5m in kobo already
    // overflows an integer.
    valueMinor: bigint('value_minor', { mode: 'number' }).notNull().default(0),
    currency: varchar('currency', { length: 3 }).notNull(),

    // True while the value is the products' total and moves with them;
    // typing a value by hand turns it off.
    valueFollowsProducts: boolean('value_follows_products')
      .notNull()
      .default(false),

    // Null only for a website lead nobody has picked up yet.
    ownerUserId: uuid('owner_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),

    source: dealSourceEnum('source').notNull().default('other'),

    neededBy: date('needed_by'),

    // The earliest open follow-up's due time, kept in step in the same
    // transaction as every change to follow-ups, so the board and the due
    // lists never search activities.
    nextFollowUpAt: timestamp('next_follow_up_at', { withTimezone: true }),

    stageEnteredAt: timestamp('stage_entered_at', { withTimezone: true })
      .defaultNow()
      .notNull(),

    onHoldReason: dealOnHoldReasonEnum('on_hold_reason'),
    lostReason: dealLostReasonEnum('lost_reason'),
    lostNote: text('lost_note'),

    wonAt: timestamp('won_at', { withTimezone: true }),
    lostAt: timestamp('lost_at', { withTimezone: true }),
    archivedAt: timestamp('archived_at', { withTimezone: true }),

    // Bumped by every write. An edit carrying an older version is refused,
    // so two people on one deal can't silently overwrite each other.
    version: integer('version').notNull().default(1),

    createdByUserId: uuid('created_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),

    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    foreignKey({
      name: 'deals_store_stage_fk',
      columns: [t.storeId, t.stageId],
      foreignColumns: [pipelineStages.storeId, pipelineStages.id],
    }),
    foreignKey({
      name: 'deals_pipeline_stage_fk',
      columns: [t.pipelineId, t.stageId],
      foreignColumns: [pipelineStages.pipelineId, pipelineStages.id],
    }),
    index('deals_store_stage_idx')
      .on(t.storeId, t.stageId)
      .where(sql`${t.archivedAt} IS NULL`),
    index('deals_pipeline_idx')
      .on(t.pipelineId)
      .where(sql`${t.archivedAt} IS NULL`),
    index('deals_owner_follow_up_idx').on(
      t.companyId,
      t.ownerUserId,
      t.nextFollowUpAt,
    ),
    index('deals_customer_idx').on(t.customerId),
  ],
);

/**
 * The deal's timeline: what was said, and what happens next.
 *
 * A follow-up is a row here with due_at; done_at or cancelled_at closes
 * it. Cancelled is kept apart from done so a follow-up a lost deal closed
 * never reads as one somebody did.
 */
export const dealActivities = pgTable(
  'deal_activities',
  {
    id: uuid('id').primaryKey().$defaultFn(defaultId),

    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),

    dealId: uuid('deal_id')
      .notNull()
      .references(() => deals.id, { onDelete: 'cascade' }),

    type: dealActivityTypeEnum('type').notNull(),
    body: text('body'),

    occurredAt: timestamp('occurred_at', { withTimezone: true })
      .defaultNow()
      .notNull(),

    dueAt: timestamp('due_at', { withTimezone: true }),
    doneAt: timestamp('done_at', { withTimezone: true }),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),

    assignedToUserId: uuid('assigned_to_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdByUserId: uuid('created_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),

    attachments: jsonb('attachments')
      .$type<DealAttachment[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),

    // From/to for a stage change or a field change, the form fields of a
    // website enquiry, and what a move needs to be undone.
    meta: jsonb('meta').$type<Record<string, unknown>>(),

    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index('deal_activities_deal_occurred_idx').on(t.dealId, t.occurredAt),
    index('deal_activities_open_follow_ups_idx')
      .on(t.assignedToUserId, t.dueAt)
      .where(
        sql`${t.type} = 'follow_up' AND ${t.doneAt} IS NULL AND ${t.cancelledAt} IS NULL`,
      ),
  ],
);

/**
 * What the customer wants, from the catalogue or written in. The price is
 * copied in when the line is added, so a deal keeps the figure it was
 * discussed at; "refresh prices" brings catalogue lines up to date.
 */
export const dealProducts = pgTable(
  'deal_products',
  {
    id: uuid('id').primaryKey().$defaultFn(defaultId),

    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),

    dealId: uuid('deal_id')
      .notNull()
      .references(() => deals.id, { onDelete: 'cascade' }),

    // Both null for a written-in line. Set null if the product goes, so
    // the line keeps its name and price.
    productId: uuid('product_id').references(() => products.id, {
      onDelete: 'set null',
    }),
    variantId: uuid('variant_id').references(() => productVariants.id, {
      onDelete: 'set null',
    }),

    name: text('name').notNull(),
    sku: varchar('sku', { length: 64 }),
    quantity: integer('quantity').notNull().default(1),
    // True minor units (kobo), converted from the naira catalogue price.
    unitPriceMinor: bigint('unit_price_minor', { mode: 'number' })
      .notNull()
      .default(0),
    position: integer('position').notNull().default(0),

    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [index('deal_products_deal_idx').on(t.dealId, t.position)],
);

/**
 * People on a deal besides its owner. A collaborator sees the deal as
 * the owner does and works on it within their role's deals.update: logs,
 * follow-ups, moves. Only the owner or someone with deals.read_all adds
 * people; handing a deal over keeps the previous owner on it here.
 */
export const dealCollaborators = pgTable(
  'deal_collaborators',
  {
    dealId: uuid('deal_id')
      .notNull()
      .references(() => deals.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    addedByUserId: uuid('added_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.dealId, t.userId] }),
    // "Deals I'm on", for the access check and the Mine filter.
    index('deal_collaborators_user_idx').on(t.userId),
  ],
);

/**
 * Events that have already moved a deal: one row per deal, kind of event
 * and the thing it came from (a quote, a payment, an invoice). Written in
 * the same transaction as the move, so a repeated event never moves a
 * deal twice and a move that failed isn't marked done.
 */
export const dealEventsProcessed = pgTable(
  'deal_events_processed',
  {
    dealId: uuid('deal_id')
      .notNull()
      .references(() => deals.id, { onDelete: 'cascade' }),
    eventType: varchar('event_type', { length: 40 }).notNull(),
    sourceId: uuid('source_id').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [primaryKey({ columns: [t.dealId, t.eventType, t.sourceId] })],
);
