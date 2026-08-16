import {
  pgTable,
  uuid,
  text,
  boolean,
  timestamp,
  time,
  date,
  integer,
  uniqueIndex,
  index,
} from 'drizzle-orm/pg-core';
import { defaultId } from 'src/infrastructure/drizzle/id';
import { bookingResources } from './booking-resources.schema';

// Recurring weekly working hours. 0 = Sunday .. 6 = Saturday (matches JS
// Date#getDay()). One row per (resource, weekday, startTime) — allows
// split shifts as two rows for the same day (e.g. 09:00-12:00 and
// 14:00-18:00).
export const bookingWeeklyHours = pgTable(
  'booking_weekly_hours',
  {
    id: uuid('id').primaryKey().$defaultFn(defaultId),
    resourceId: uuid('resource_id')
      .notNull()
      .references(() => bookingResources.id, { onDelete: 'cascade' }),

    dayOfWeek: integer('day_of_week').notNull(), // 0-6
    startTime: time('start_time').notNull(), // "09:00"
    endTime: time('end_time').notNull(), // "18:00"

    isActive: boolean('is_active').notNull().default(true),
  },
  (t) => [
    index('idx_booking_weekly_hours_resource').on(t.resourceId),
    uniqueIndex('uq_booking_weekly_hours_slot').on(
      t.resourceId,
      t.dayOfWeek,
      t.startTime,
    ),
  ],
);

// Overrides a specific calendar date — either fully closed, or a custom
// open window that replaces the weekly-hours default for that day.
export const bookingDateOverrides = pgTable(
  'booking_date_overrides',
  {
    id: uuid('id').primaryKey().$defaultFn(defaultId),
    resourceId: uuid('resource_id')
      .notNull()
      .references(() => bookingResources.id, { onDelete: 'cascade' }),

    // mode: 'string' keeps this as a plain "YYYY-MM-DD" string end to end
    // — Drizzle's default 'date' mode deserializes into a JS Date at UTC
    // midnight, which then round-trips through the API as an ISO
    // timestamp; formatting that in local time on a device behind UTC
    // rolls it back to the previous day (the exact "close the 20th, grid
    // shows the 19th closed" bug this fixes).
    date: date('date', { mode: 'string' }).notNull(),
    isClosed: boolean('is_closed').notNull().default(true),

    // Only meaningful when isClosed = false (a custom open window).
    startTime: time('start_time'),
    endTime: time('end_time'),

    reason: text('reason'), // "Bank holiday", "Fully booked for a wedding"

    createdAt: timestamp('created_at', { mode: 'date' }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('uq_booking_date_overrides').on(t.resourceId, t.date),
    index('idx_booking_date_overrides_resource').on(t.resourceId),
  ],
);
