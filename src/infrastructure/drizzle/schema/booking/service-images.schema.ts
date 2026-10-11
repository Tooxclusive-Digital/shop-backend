import {
  pgTable,
  uuid,
  integer,
  timestamp,
  uniqueIndex,
  index,
} from 'drizzle-orm/pg-core';
import { defaultId } from 'src/infrastructure/drizzle/id';
import { companies } from '../companies/companies.schema';
import { media } from '../content/media/media.schema';
import { services } from './services.schema';

// A service's photos after its cover. The cover stays services.image_id,
// so everything that shows one photo (menus, cards, the app) is
// unchanged; a booking theme's service page shows the cover and then
// these, in position order.
export const serviceImages = pgTable(
  'service_images',
  {
    id: uuid('id').primaryKey().$defaultFn(defaultId),

    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    serviceId: uuid('service_id')
      .notNull()
      .references(() => services.id, { onDelete: 'cascade' }),
    mediaId: uuid('media_id')
      .notNull()
      .references(() => media.id, { onDelete: 'cascade' }),

    position: integer('position').notNull().default(0),

    createdAt: timestamp('created_at', { mode: 'date' }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('uq_service_images_service_media').on(t.serviceId, t.mediaId),
    index('idx_service_images_service_position').on(t.serviceId, t.position),
  ],
);
