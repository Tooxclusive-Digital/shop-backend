"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.loyaltySettings = void 0;
const pg_core_1 = require("drizzle-orm/pg-core");
const id_1 = require("../../id");
const companies_schema_1 = require("../companies/companies.schema");
exports.loyaltySettings = (0, pg_core_1.pgTable)('loyalty_settings', {
    id: (0, pg_core_1.uuid)('id').primaryKey().$defaultFn(id_1.defaultId),
    companyId: (0, pg_core_1.uuid)('company_id')
        .notNull()
        .references(() => companies_schema_1.companies.id, { onDelete: 'cascade' }),
    enabled: (0, pg_core_1.boolean)('enabled').notNull().default(true),
    earnRate: (0, pg_core_1.integer)('earn_rate').notNull().default(1),
    earnAmount: (0, pg_core_1.integer)('earn_amount').notNull().default(100),
    pointValueMinor: (0, pg_core_1.integer)('point_value_minor').notNull().default(1000),
    minRedemptionPoints: (0, pg_core_1.integer)('min_redemption_points').notNull().default(50),
    createdAt: (0, pg_core_1.timestamp)('created_at', { withTimezone: true }).defaultNow(),
    updatedAt: (0, pg_core_1.timestamp)('updated_at', { withTimezone: true }).defaultNow(),
}, (t) => [(0, pg_core_1.uniqueIndex)('loyalty_settings_company_unique').on(t.companyId)]);
//# sourceMappingURL=loyalty-settings.schema.js.map