import {
  pgTable,
  uuid,
  text,
  boolean,
  timestamp,
  uniqueIndex,
  index,
} from 'drizzle-orm/pg-core';
import { defaultId } from 'src/infrastructure/drizzle/id';
import { companies } from '../companies/companies.schema';
import { stores } from '../commerce/stores/stores.schema';
import { media } from '../content/media/media.schema';
import { services } from './services.schema';

// Who or what performs a service — a person, a chair, a room. v1 UX
// assumes exactly one resource per store (auto-created on setup, no
// staff-picker on the storefront), but the schema stays multi-resource
// capable for stores that need it later.
export const bookingResources = pgTable(
  'booking_resources',
  {
    id: uuid('id').primaryKey().$defaultFn(defaultId),

    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'cascade' }),

    name: text('name').notNull(), // "Emilia Duncan"
    role: text('role'), // "Bridal Makeup Artist"
    avatarMediaId: uuid('avatar_media_id').references(() => media.id, {
      onDelete: 'set null',
    }),

    // IANA tz the resource's availability/working hours are defined in —
    // needed to correctly compute open slots across DST changes.
    timezone: text('timezone').notNull().default('Europe/London'),

    isActive: boolean('is_active').notNull().default(true),

    createdAt: timestamp('created_at', { mode: 'date' }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { mode: 'date' }).notNull().defaultNow(),
  },
  (t) => [index('idx_booking_resources_store').on(t.storeId)],
);

// Which services a given resource can perform. A resource with no rows
// here is assumed able to perform ALL of the store's services (the
// default single-person-studio case); explicit rows scope it down for
// multi-staff stores.
export const bookingResourceServices = pgTable(
  'booking_resource_services',
  {
    id: uuid('id').primaryKey().$defaultFn(defaultId),
    resourceId: uuid('resource_id')
      .notNull()
      .references(() => bookingResources.id, { onDelete: 'cascade' }),
    serviceId: uuid('service_id')
      .notNull()
      .references(() => services.id, { onDelete: 'cascade' }),
  },
  (t) => [
    uniqueIndex('uq_booking_resource_services').on(t.resourceId, t.serviceId),
  ],
);
