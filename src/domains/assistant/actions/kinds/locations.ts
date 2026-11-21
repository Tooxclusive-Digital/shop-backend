import { and, eq } from 'drizzle-orm';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { inventoryLocations } from 'src/infrastructure/drizzle/schema';
import { LocationAccessService } from 'src/domains/iam/location-access/location-access.service';
import { ActionScope, isUuid } from '../action.types';

export type PickedLocation = { id: string; name: string };

/**
 * The location a stock change happens at: the one named, or the store's
 * only one; otherwise the model is told to ask, with the choices. A
 * made-up id is said to be one, so the model looks it up rather than
 * asking again. Only the person's own locations (LocationAccessService).
 */
export async function pickLocation(
  database: db,
  locationAccess: LocationAccessService,
  locationId: unknown,
  scope: ActionScope,
): Promise<PickedLocation | { error: string }> {
  if (
    locationId !== undefined &&
    locationId !== null &&
    locationId !== '' &&
    !isUuid(locationId)
  ) {
    return {
      error: `"${String(locationId).slice(0, 60)}" isn't a location id. Use the locationId from get_stock_by_sku or get_locations; never make one up.`,
    };
  }
  const rows = await database
    .select({ id: inventoryLocations.id, name: inventoryLocations.name })
    .from(inventoryLocations)
    .where(
      and(
        eq(inventoryLocations.companyId, scope.companyId),
        eq(inventoryLocations.storeId, scope.storeId),
        eq(inventoryLocations.isActive, true),
      ),
    )
    .execute();

  let picked: PickedLocation | undefined;
  if (isUuid(locationId)) {
    picked = rows.find((r) => r.id === String(locationId).trim());
    if (!picked) return { error: "That location isn't one of this store's." };
  } else if (rows.length === 1) {
    picked = rows[0];
  } else if (!rows.length) {
    return { error: 'This store has no active locations.' };
  } else {
    return {
      error: `Ask which location, then pass its locationId: ${rows
        .map((r) => `${r.name} (${r.id})`)
        .join(', ')}.`,
    };
  }

  try {
    await locationAccess.assertCanActAt(
      { id: scope.userId, permissions: scope.permissions },
      undefined,
      picked.id,
    );
  } catch {
    return {
      error: `This person can only change stock at their own locations, and ${picked.name} isn't one of them.`,
    };
  }
  return picked;
}
