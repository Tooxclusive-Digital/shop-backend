"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.paymentLinks = void 0;
const pg_core_1 = require("drizzle-orm/pg-core");
const id_1 = require("../../../id");
const companies_schema_1 = require("../../companies/companies.schema");
const stores_schema_1 = require("../../commerce/stores/stores.schema");
exports.paymentLinks = (0, pg_core_1.pgTable)('payment_links', {
    id: (0, pg_core_1.uuid)('id').primaryKey().$defaultFn(id_1.defaultId),
    companyId: (0, pg_core_1.uuid)('company_id')
        .notNull()
        .references(() => companies_schema_1.companies.id, { onDelete: 'cascade' }),
    storeId: (0, pg_core_1.uuid)('store_id')
        .notNull()
        .references(() => stores_schema_1.stores.id, { onDelete: 'cascade' }),
    token: (0, pg_core_1.varchar)('token', { length: 32 }).notNull(),
    title: (0, pg_core_1.text)('title').notNull(),
    description: (0, pg_core_1.text)('description'),
    currency: (0, pg_core_1.varchar)('currency', { length: 8 }).notNull(),
    amountMinor: (0, pg_core_1.bigint)('amount_minor', { mode: 'number' }).notNull(),
    status: (0, pg_core_1.varchar)('status', { length: 16 })
        .notNull()
        .default('active')
        .$type(),
    maxUses: (0, pg_core_1.integer)('max_uses'),
    usedCount: (0, pg_core_1.integer)('used_count').notNull().default(0),
    expiresAt: (0, pg_core_1.timestamp)('expires_at', { withTimezone: true }),
    createdByUserId: (0, pg_core_1.uuid)('created_by_user_id'),
    createdAt: (0, pg_core_1.timestamp)('created_at', { withTimezone: true })
        .defaultNow()
        .notNull(),
    updatedAt: (0, pg_core_1.timestamp)('updated_at', { withTimezone: true })
        .defaultNow()
        .notNull(),
}, (t) => [
    (0, pg_core_1.uniqueIndex)('payment_links_token_uq').on(t.token),
    (0, pg_core_1.index)('payment_links_company_idx').on(t.companyId),
    (0, pg_core_1.index)('payment_links_store_idx').on(t.storeId),
]);
//# sourceMappingURL=payment-links.schema.js.map