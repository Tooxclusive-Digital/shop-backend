"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.shippingOptions = void 0;
const pg_core_1 = require("drizzle-orm/pg-core");
const companies_schema_1 = require("../companies/companies.schema");
const id_1 = require("../../id");
const stores_schema_1 = require("../commerce/stores/stores.schema");
exports.shippingOptions = (0, pg_core_1.pgTable)('shipping_options', {
    id: (0, pg_core_1.uuid)('id').primaryKey().$defaultFn(id_1.defaultId),
    companyId: (0, pg_core_1.uuid)('company_id')
        .notNull()
        .references(() => companies_schema_1.companies.id, { onDelete: 'cascade' }),
    storeId: (0, pg_core_1.uuid)('store_id')
        .notNull()
        .references(() => stores_schema_1.stores.id, { onDelete: 'cascade' }),
    name: (0, pg_core_1.text)('name').notNull(),
    states: (0, pg_core_1.jsonb)('states').$type().notNull().default([]),
    price: (0, pg_core_1.numeric)('price', { precision: 10, scale: 2 }).notNull().default('0'),
    isActive: (0, pg_core_1.boolean)('is_active').notNull().default(true),
    sortOrder: (0, pg_core_1.integer)('sort_order').notNull().default(0),
    createdAt: (0, pg_core_1.timestamp)('created_at', { withTimezone: true })
        .notNull()
        .defaultNow(),
    updatedAt: (0, pg_core_1.timestamp)('updated_at', { withTimezone: true })
        .notNull()
        .defaultNow(),
}, (t) => [
    (0, pg_core_1.index)('shipping_options_company_idx').on(t.companyId),
    (0, pg_core_1.index)('shipping_options_company_store_idx').on(t.companyId, t.storeId),
    (0, pg_core_1.index)('shipping_options_company_active_idx').on(t.companyId, t.isActive),
]);
//# sourceMappingURL=shipping-options.schema.js.map