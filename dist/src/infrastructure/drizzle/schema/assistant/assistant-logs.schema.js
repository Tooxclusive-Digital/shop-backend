"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.assistantLogs = void 0;
const pg_core_1 = require("drizzle-orm/pg-core");
const companies_schema_1 = require("../companies/companies.schema");
const stores_schema_1 = require("../commerce/stores/stores.schema");
const users_schema_1 = require("../iam/users.schema");
exports.assistantLogs = (0, pg_core_1.pgTable)('assistant_logs', {
    id: (0, pg_core_1.uuid)('id').primaryKey().defaultRandom(),
    companyId: (0, pg_core_1.uuid)('company_id')
        .notNull()
        .references(() => companies_schema_1.companies.id, { onDelete: 'cascade' }),
    storeId: (0, pg_core_1.uuid)('store_id')
        .notNull()
        .references(() => stores_schema_1.stores.id, { onDelete: 'cascade' }),
    userId: (0, pg_core_1.uuid)('user_id')
        .notNull()
        .references(() => users_schema_1.users.id, { onDelete: 'cascade' }),
    userMessage: (0, pg_core_1.text)('user_message').notNull(),
    assistantReply: (0, pg_core_1.text)('assistant_reply').notNull(),
    toolCalls: (0, pg_core_1.jsonb)('tool_calls'),
    model: (0, pg_core_1.text)('model').notNull(),
    latencyMs: (0, pg_core_1.integer)('latency_ms'),
    rating: (0, pg_core_1.text)('rating'),
    reviewedBy: (0, pg_core_1.uuid)('reviewed_by'),
    reviewedAt: (0, pg_core_1.timestamp)('reviewed_at', { mode: 'date' }),
    createdAt: (0, pg_core_1.timestamp)('created_at', { mode: 'date' }).notNull().defaultNow(),
}, (t) => [
    (0, pg_core_1.index)('assistant_logs_company_created_idx').on(t.companyId, t.createdAt),
    (0, pg_core_1.index)('assistant_logs_company_store_idx').on(t.companyId, t.storeId),
]);
//# sourceMappingURL=assistant-logs.schema.js.map