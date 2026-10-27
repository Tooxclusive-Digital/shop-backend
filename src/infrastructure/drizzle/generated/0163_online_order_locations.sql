ALTER TABLE "inventory_locations" ADD COLUMN "fulfills_online_orders" boolean DEFAULT false NOT NULL;--> statement-breakpoint
-- Online orders have only ever shipped from warehouses: those keep doing
-- so, and shops stay off until the merchant switches one on.
UPDATE "inventory_locations" SET "fulfills_online_orders" = true
WHERE "type" = 'warehouse';
