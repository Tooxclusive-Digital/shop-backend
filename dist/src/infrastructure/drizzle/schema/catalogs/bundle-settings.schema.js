"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.bundleSettings = void 0;
const pg_core_1 = require("drizzle-orm/pg-core");
const products_schema_1 = require("./products.schema");
exports.bundleSettings = (0, pg_core_1.pgTable)('bundle_settings', {
    bundleProductId: (0, pg_core_1.uuid)('bundle_product_id')
        .primaryKey()
        .references(() => products_schema_1.products.id, { onDelete: 'cascade' }),
    discountPercent: (0, pg_core_1.numeric)('discount_percent', { precision: 5, scale: 2 })
        .notNull()
        .default('0'),
    createdAt: (0, pg_core_1.timestamp)('created_at', { mode: 'date' }).notNull().defaultNow(),
    updatedAt: (0, pg_core_1.timestamp)('updated_at', { mode: 'date' }).notNull().defaultNow(),
});
//# sourceMappingURL=bundle-settings.schema.js.map