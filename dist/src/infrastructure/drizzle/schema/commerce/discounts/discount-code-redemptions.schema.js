"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.discountCodeRedemptions = void 0;
const pg_core_1 = require("drizzle-orm/pg-core");
const id_1 = require("../../../id");
const companies_schema_1 = require("../../companies/companies.schema");
const stores_schema_1 = require("../stores/stores.schema");
const discount_codes_schema_1 = require("./discount-codes.schema");
const carts_schema_1 = require("../cart/carts.schema");
const checkouts_schema_1 = require("../checkout/checkouts.schema");
const orders_schema_1 = require("../orders/orders.schema");
const customers_schema_1 = require("../../customers/customers.schema");
exports.discountCodeRedemptions = (0, pg_core_1.pgTable)('discount_code_redemptions', {
    id: (0, pg_core_1.uuid)('id').primaryKey().$defaultFn(id_1.defaultId),
    companyId: (0, pg_core_1.uuid)('company_id')
        .notNull()
        .references(() => companies_schema_1.companies.id, { onDelete: 'cascade' }),
    storeId: (0, pg_core_1.uuid)('store_id')
        .notNull()
        .references(() => stores_schema_1.stores.id, { onDelete: 'cascade' }),
    discountCodeId: (0, pg_core_1.uuid)('discount_code_id')
        .notNull()
        .references(() => discount_codes_schema_1.discountCodes.id, { onDelete: 'cascade' }),
    cartId: (0, pg_core_1.uuid)('cart_id').references(() => carts_schema_1.carts.id, {
        onDelete: 'set null',
    }),
    checkoutId: (0, pg_core_1.uuid)('checkout_id').references(() => checkouts_schema_1.checkouts.id, {
        onDelete: 'set null',
    }),
    orderId: (0, pg_core_1.uuid)('order_id').references(() => orders_schema_1.orders.id, {
        onDelete: 'set null',
    }),
    customerId: (0, pg_core_1.uuid)('customer_id').references(() => customers_schema_1.customers.id, {
        onDelete: 'set null',
    }),
    guestToken: (0, pg_core_1.varchar)('guest_token', { length: 255 }),
    discountAmount: (0, pg_core_1.numeric)('discount_amount', {
        precision: 12,
        scale: 2,
    }).notNull(),
    status: (0, pg_core_1.varchar)('status', { length: 16 }).notNull().default('reserved'),
    redeemedAt: (0, pg_core_1.timestamp)('redeemed_at', { withTimezone: true })
        .notNull()
        .defaultNow(),
}, (t) => [
    (0, pg_core_1.index)('discount_code_redemptions_company_idx').on(t.companyId),
    (0, pg_core_1.index)('discount_code_redemptions_code_idx').on(t.discountCodeId),
    (0, pg_core_1.index)('discount_code_redemptions_customer_idx').on(t.customerId),
    (0, pg_core_1.index)('discount_code_redemptions_guest_idx').on(t.guestToken),
    (0, pg_core_1.uniqueIndex)('discount_code_redemptions_cart_code_unique').on(t.cartId, t.discountCodeId),
]);
//# sourceMappingURL=discount-code-redemptions.schema.js.map