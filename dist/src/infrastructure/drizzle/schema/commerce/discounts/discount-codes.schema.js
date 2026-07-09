"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.discountCodes = void 0;
const pg_core_1 = require("drizzle-orm/pg-core");
const id_1 = require("../../../id");
const companies_schema_1 = require("../../companies/companies.schema");
const stores_schema_1 = require("../stores/stores.schema");
exports.discountCodes = (0, pg_core_1.pgTable)('discount_codes', {
    id: (0, pg_core_1.uuid)('id').primaryKey().$defaultFn(id_1.defaultId),
    companyId: (0, pg_core_1.uuid)('company_id')
        .notNull()
        .references(() => companies_schema_1.companies.id, { onDelete: 'cascade' }),
    storeId: (0, pg_core_1.uuid)('store_id')
        .notNull()
        .references(() => stores_schema_1.stores.id, { onDelete: 'cascade' }),
    code: (0, pg_core_1.varchar)('code', { length: 64 }).notNull(),
    description: (0, pg_core_1.text)('description'),
    type: (0, pg_core_1.varchar)('type', { length: 16 }).notNull(),
    value: (0, pg_core_1.numeric)('value', { precision: 12, scale: 2 }),
    currency: (0, pg_core_1.varchar)('currency', { length: 10 }).notNull().default('NGN'),
    minimumPurchaseAmount: (0, pg_core_1.numeric)('minimum_purchase_amount', {
        precision: 12,
        scale: 2,
    }),
    maxDiscountAmount: (0, pg_core_1.numeric)('max_discount_amount', {
        precision: 12,
        scale: 2,
    }),
    usageLimitTotal: (0, pg_core_1.integer)('usage_limit_total'),
    usageLimitPerCustomer: (0, pg_core_1.integer)('usage_limit_per_customer')
        .notNull()
        .default(1),
    timesRedeemed: (0, pg_core_1.integer)('times_redeemed').notNull().default(0),
    eligibility: (0, pg_core_1.varchar)('eligibility', { length: 32 })
        .notNull()
        .default('all'),
    startsAt: (0, pg_core_1.timestamp)('starts_at', { withTimezone: true }),
    endsAt: (0, pg_core_1.timestamp)('ends_at', { withTimezone: true }),
    isActive: (0, pg_core_1.boolean)('is_active').notNull().default(true),
    metadata: (0, pg_core_1.jsonb)('metadata').$type(),
    createdAt: (0, pg_core_1.timestamp)('created_at', { withTimezone: true })
        .notNull()
        .defaultNow(),
    updatedAt: (0, pg_core_1.timestamp)('updated_at', { withTimezone: true })
        .notNull()
        .defaultNow(),
    deletedAt: (0, pg_core_1.timestamp)('deleted_at', { withTimezone: true }),
}, (t) => [
    (0, pg_core_1.index)('discount_codes_company_idx').on(t.companyId),
    (0, pg_core_1.index)('discount_codes_store_idx').on(t.storeId),
    (0, pg_core_1.uniqueIndex)('discount_codes_store_code_unique').on(t.storeId, t.code),
    (0, pg_core_1.index)('discount_codes_active_dates_idx').on(t.storeId, t.isActive, t.startsAt, t.endsAt),
]);
//# sourceMappingURL=discount-codes.schema.js.map