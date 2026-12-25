import { isNull, sql } from 'drizzle-orm';
import {
  storefrontEvents,
  storefrontSessions,
} from 'src/infrastructure/drizzle/schema';

/** Visits by people: leaves out the ones marked as a robot's. */
export const peopleOnly = () => isNull(storefrontSessions.robot);

/**
 * Events from people's visits. The mark is on the visit alone, so a visit
 * counted after all (see isAction) brings its earlier page views with it.
 */
export const eventsByPeople = () => sql`not exists (
  select 1 from storefront_sessions robots
  where robots.company_id = ${storefrontEvents.companyId}
    and robots.session_id = ${storefrontEvents.sessionId}
    and robots.robot is not null
)`;
