import { and, eq } from 'drizzle-orm';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { inventoryLocations } from 'src/infrastructure/drizzle/schema';
import { LocationAccessService } from 'src/domains/iam/location-access/location-access.service';
import { ActionScope, isUuid, ADMIN_WEB_AGENT } from '../action.types';

export type PickedLocation = { id: string; name: string };

/**
 * The location a stock change happens at: the one named by id or by name
 * ("Lekki showroom", or "the warehouse" when exactly one is a warehouse),
 * or the store's only one; otherwise the model is told to ask, with the
 * choices. Only the person's own locations (LocationAccessService).
 */
export async function pickLocation(
  database: db,
  locationAccess: LocationAccessService,
  locationId: unknown,
  scope: ActionScope,
): Promise<PickedLocation | { error: string }> {
  const rows = await database
    .select({
      id: inventoryLocations.id,
      name: inventoryLocations.name,
      type: inventoryLocations.type,
    })
    .from(inventoryLocations)
    .where(
      and(
        eq(inventoryLocations.companyId, scope.companyId),
        eq(inventoryLocations.storeId, scope.storeId),
        eq(inventoryLocations.isActive, true),
      ),
    )
    .execute();
  const choices = () => rows.map((r) => `${r.name} (${r.id})`).join(', ');

  const given =
    locationId === undefined || locationId === null
      ? ''
      : String(locationId).trim();
  let picked: PickedLocation | undefined;
  if (isUuid(given)) {
    picked = rows.find((r) => r.id === given);
    if (!picked) return { error: "That location isn't one of this store's." };
  } else if (given) {
    // A name, as the merchant said it.
    const term = given.toLowerCase().replace(/^the\s+/, '');
    const exact = rows.filter((r) => r.name.trim().toLowerCase() === term);
    const partial = rows.filter((r) => {
      const name = r.name.trim().toLowerCase();
      return name.includes(term) || term.includes(name);
    });
    const byType = rows.filter((r) =>
      term.includes((r.type ?? '').toLowerCase()),
    );
    const found = exact.length
      ? exact
      : partial.length
        ? partial
        : byType.length === 1
          ? byType
          : [];
    if (found.length !== 1) {
      return {
        error: found.length
          ? `"${given}" could be ${found.map((r) => r.name).join(' or ')}: ask which, then pass its locationId.`
          : `No location called "${given}". This store's locations: ${choices() || 'none'}.`,
      };
    }
    picked = found[0];
  } else if (rows.length === 1) {
    picked = rows[0];
  } else if (!rows.length) {
    return { error: 'This store has no active locations.' };
  } else {
    return {
      error: `Ask which location, then pass its locationId: ${choices()}.`,
    };
  }

  try {
    await locationAccess.assertCanActAt(
      { id: scope.userId, permissions: scope.permissions },
      ADMIN_WEB_AGENT,
      picked.id,
    );
  } catch {
    return {
      error: `This person can only change stock at their own locations, and ${picked.name} isn't one of them.`,
    };
  }
  return { id: picked.id, name: picked.name };
}
