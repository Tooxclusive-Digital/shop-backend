"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.loyaltyBalances = void 0;
const pg_core_1 = require("drizzle-orm/pg-core");
const id_1 = require("../../id");
exports.loyaltyBalances = (0, pg_core_1.pgTable)('loyalty_balances', {
    id: (0, pg_core_1.uuid)('id').primaryKey().$defaultFn(id_1.defaultId),
    companyId: (0, pg_core_1.uuid)('company_id').notNull(),
    customerId: (0, pg_core_1.uuid)('customer_id').notNull(),
    points: (0, pg_core_1.integer)('points').notNull().default(0),
    lifetimeEarned: (0, pg_core_1.integer)('lifetime_earned').notNull().default(0),
    updatedAt: (0, pg_core_1.timestamp)('updated_at', { withTimezone: true }).defaultNow(),
}, (t) => [
    (0, pg_core_1.uniqueIndex)('loyalty_balances_customer_unique').on(t.companyId, t.customerId),
    (0, pg_core_1.index)('loyalty_balances_company_idx').on(t.companyId),
]);
//# sourceMappingURL=loyalty-balances.schema.js.map