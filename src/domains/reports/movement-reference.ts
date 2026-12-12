import { ne, sql } from 'drizzle-orm';
import {
  inventoryMovements,
  inventoryTransfers,
  orders,
  stockCounts,
} from 'src/infrastructure/drizzle/schema';

/**
 * The order number, transfer or stock count reference a stock movement
 * belongs to.
 *
 * A movement stores only a type and an id (`ref_type`, `ref_id`), so a
 * report printing those shows "order", not which one. This names the
 * record, for old movements as well as new.
 */
export const MOVEMENT_REFERENCE = sql<string | null>`case
  when ${inventoryMovements.refType} in ('order', 'pos') then
    (select ${orders.orderNumber} from ${orders} where ${orders.id} = ${inventoryMovements.refId})
  when ${inventoryMovements.refType} = 'transfer' then
    (select coalesce(${inventoryTransfers.reference}, upper(left(${inventoryTransfers.id}::text, 8)))
       from ${inventoryTransfers} where ${inventoryTransfers.id} = ${inventoryMovements.refId})
  when ${inventoryMovements.refType} = 'stock_count' then
    (select ${stockCounts.reference} from ${stockCounts} where ${stockCounts.id} = ${inventoryMovements.refId})
end`;

/**
 * Movements that change stock on hand.
 *
 * A reservation sets stock aside without moving it: on-hand change 0. On
 * a payment-first order the reservation is made and fulfilled in the same
 * instant at dispatch, so listing it adds a 0 row beside every real one.
 */
export const CHANGES_ON_HAND = ne(inventoryMovements.deltaAvailable, 0);

/** Said above a movements table, so the missing reservations are explained. */
export const RESERVATIONS_LEFT_OUT =
  "Reservations aren't listed: they set stock aside for an order without changing what's on hand.";
