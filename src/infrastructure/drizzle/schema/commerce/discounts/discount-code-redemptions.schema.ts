import {
  pgTable,
  uuid,
  varchar,
  numeric,
  timestamp,
  index,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { defaultId } from 'src/infrastructure/drizzle/id';
import { companies } from '../../companies/companies.schema';
import { stores } from '../stores/stores.schema';
import { discountCodes } from './discount-codes.schema';
import { carts } from '../cart/carts.schema';
import { checkouts } from '../checkout/checkouts.schema';
import { orders } from '../orders/orders.schema';
import { customers } from '../../customers/customers.schema';

export const discountCodeRedemptions = pgTable(
  'discount_code_redemptions',
  {
    id: uuid('id').primaryKey().$defaultFn(defaultId),

    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),

    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'cascade' }),

    discountCodeId: uuid('discount_code_id')
      .notNull()
      .references(() => discountCodes.id, { onDelete: 'cascade' }),

    cartId: uuid('cart_id').references(() => carts.id, {
      onDelete: 'set null',
    }),
    checkoutId: uuid('checkout_id').references(() => checkouts.id, {
      onDelete: 'set null',
    }),
    orderId: uuid('order_id').references(() => orders.id, {
      onDelete: 'set null',
    }),

    customerId: uuid('customer_id').references(() => customers.id, {
      onDelete: 'set null',
    }),
    guestToken: varchar('guest_token', { length: 255 }),

    discountAmount: numeric('discount_amount', {
      precision: 12,
      scale: 2,
    }).notNull(),

    // 'reserved' | 'confirmed' | 'released'
    status: varchar('status', { length: 16 }).notNull().default('reserved'),

    redeemedAt: timestamp('redeemed_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index('discount_code_redemptions_company_idx').on(t.companyId),
    index('discount_code_redemptions_code_idx').on(t.discountCodeId),
    index('discount_code_redemptions_customer_idx').on(t.customerId),
    index('discount_code_redemptions_guest_idx').on(t.guestToken),
    uniqueIndex('discount_code_redemptions_cart_code_unique').on(
      t.cartId,
      t.discountCodeId,
    ),
  ],
);

export type DiscountCodeRedemption =
  typeof discountCodeRedemptions.$inferSelect;
export type NewDiscountCodeRedemption =
  typeof discountCodeRedemptions.$inferInsert;
