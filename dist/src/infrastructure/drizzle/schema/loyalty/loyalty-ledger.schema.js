"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.loyaltyLedger = void 0;
const pg_core_1 = require("drizzle-orm/pg-core");
const id_1 = require("../../id");
exports.loyaltyLedger = (0, pg_core_1.pgTable)('loyalty_ledger', {
    id: (0, pg_core_1.uuid)('id').primaryKey().$defaultFn(id_1.defaultId),
    companyId: (0, pg_core_1.uuid)('company_id').notNull(),
    customerId: (0, pg_core_1.uuid)('customer_id').notNull(),
    points: (0, pg_core_1.integer)('points').notNull(),
    type: (0, pg_core_1.text)('type').notNull().$type(),
    referenceId: (0, pg_core_1.uuid)('reference_id'),
    referenceType: (0, pg_core_1.text)('reference_type').$type(),
    note: (0, pg_core_1.text)('note'),
    createdAt: (0, pg_core_1.timestamp)('created_at', { withTimezone: true }).defaultNow(),
}, (t) => [
    (0, pg_core_1.index)('loyalty_ledger_customer_idx').on(t.companyId, t.customerId, t.createdAt),
    (0, pg_core_1.index)('loyalty_ledger_order_earn_idx').on(t.companyId, t.referenceId, t.type),
]);
//# sourceMappingURL=loyalty-ledger.schema.js.map