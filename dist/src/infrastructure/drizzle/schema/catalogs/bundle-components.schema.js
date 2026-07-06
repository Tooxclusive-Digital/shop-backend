"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.bundleComponents = void 0;
const pg_core_1 = require("drizzle-orm/pg-core");
const companies_schema_1 = require("../companies/companies.schema");
const products_schema_1 = require("./products.schema");
const id_1 = require("../../id");
exports.bundleComponents = (0, pg_core_1.pgTable)('bundle_components', {
    id: (0, pg_core_1.uuid)('id').primaryKey().$defaultFn(id_1.defaultId),
    companyId: (0, pg_core_1.uuid)('company_id')
        .notNull()
        .references(() => companies_schema_1.companies.id, { onDelete: 'cascade' }),
    bundleProductId: (0, pg_core_1.uuid)('bundle_product_id')
        .notNull()
        .references(() => products_schema_1.products.id, { onDelete: 'cascade' }),
    componentProductId: (0, pg_core_1.uuid)('component_product_id')
        .notNull()
        .references(() => products_schema_1.products.id, { onDelete: 'restrict' }),
    quantity: (0, pg_core_1.integer)('quantity').notNull().default(1),
    sortOrder: (0, pg_core_1.integer)('sort_order').notNull().default(0),
    createdAt: (0, pg_core_1.timestamp)('created_at', { mode: 'date' }).notNull().defaultNow(),
    updatedAt: (0, pg_core_1.timestamp)('updated_at', { mode: 'date' }).notNull().defaultNow(),
}, (t) => [
    (0, pg_core_1.uniqueIndex)('bundle_components_bundle_component_unique').on(t.bundleProductId, t.componentProductId),
    (0, pg_core_1.index)('idx_bundle_components_company_id').on(t.companyId),
    (0, pg_core_1.index)('idx_bundle_components_bundle_product_id').on(t.bundleProductId),
    (0, pg_core_1.index)('idx_bundle_components_component_product_id').on(t.componentProductId),
]);
//# sourceMappingURL=bundle-components.schema.js.map