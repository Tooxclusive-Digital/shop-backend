import { relations } from 'drizzle-orm';

import { serviceCategories } from './service-categories.schema';
import { services } from './services.schema';
import {
  bookingResources,
  bookingResourceServices,
} from './booking-resources.schema';
import {
  bookingWeeklyHours,
  bookingDateOverrides,
} from './booking-availability.schema';
import { appointments } from './appointments.schema';

// Service Categories ----------------------------------------------------------
export const serviceCategoriesRelations = relations(
  serviceCategories,
  ({ many }) => ({
    services: many(services),
  }),
);

// Services ----------------------------------------------------------------------
export const servicesRelations = relations(services, ({ one, many }) => ({
  category: one(serviceCategories, {
    fields: [services.categoryId],
    references: [serviceCategories.id],
  }),
  resourceServices: many(bookingResourceServices),
  appointments: many(appointments),
}));

// Booking Resources -------------------------------------------------------------
export const bookingResourcesRelations = relations(
  bookingResources,
  ({ many }) => ({
    resourceServices: many(bookingResourceServices),
    weeklyHours: many(bookingWeeklyHours),
    dateOverrides: many(bookingDateOverrides),
    appointments: many(appointments),
  }),
);

export const bookingResourceServicesRelations = relations(
  bookingResourceServices,
  ({ one }) => ({
    resource: one(bookingResources, {
      fields: [bookingResourceServices.resourceId],
      references: [bookingResources.id],
    }),
    service: one(services, {
      fields: [bookingResourceServices.serviceId],
      references: [services.id],
    }),
  }),
);

// Availability --------------------------------------------------------------------
export const bookingWeeklyHoursRelations = relations(
  bookingWeeklyHours,
  ({ one }) => ({
    resource: one(bookingResources, {
      fields: [bookingWeeklyHours.resourceId],
      references: [bookingResources.id],
    }),
  }),
);

export const bookingDateOverridesRelations = relations(
  bookingDateOverrides,
  ({ one }) => ({
    resource: one(bookingResources, {
      fields: [bookingDateOverrides.resourceId],
      references: [bookingResources.id],
    }),
  }),
);

// Appointments --------------------------------------------------------------------
export const appointmentsRelations = relations(appointments, ({ one }) => ({
  service: one(services, {
    fields: [appointments.serviceId],
    references: [services.id],
  }),
  resource: one(bookingResources, {
    fields: [appointments.resourceId],
    references: [bookingResources.id],
  }),
}));
