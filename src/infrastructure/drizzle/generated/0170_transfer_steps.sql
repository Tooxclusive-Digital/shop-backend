ALTER TABLE "inventory_transfers" ADD COLUMN "requested_by" uuid;--> statement-breakpoint
ALTER TABLE "inventory_transfers" ADD COLUMN "requested_at" timestamp;--> statement-breakpoint
ALTER TABLE "inventory_transfers" ADD COLUMN "dispatched_by" uuid;--> statement-breakpoint
ALTER TABLE "inventory_transfers" ADD COLUMN "dispatched_at" timestamp;--> statement-breakpoint
ALTER TABLE "inventory_transfers" ADD COLUMN "received_by" uuid;--> statement-breakpoint
ALTER TABLE "inventory_transfers" ADD COLUMN "cancelled_by" uuid;--> statement-breakpoint
ALTER TABLE "inventory_transfers" ADD COLUMN "cancelled_at" timestamp;--> statement-breakpoint
ALTER TABLE "inventory_transfers" ADD COLUMN "cancel_reason" text;--> statement-breakpoint
ALTER TABLE "inventory_transfers" ADD COLUMN "stock_out" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "inventory_transfer_items" ADD COLUMN "quantity_dispatched" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "inventory_transfer_items" ADD COLUMN "quantity_received" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "inventory_transfer_items" ADD COLUMN "quantity_damaged" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "inventory_transfer_items" ADD COLUMN "quantity_written_off" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "inventory_transfer_items" ADD COLUMN "quantity_returned" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
-- Existing completed transfers moved all their stock when completed: they
-- count as dispatched and received in full, with the stock out of the
-- origin. completed_at was never set by the old status change, so it falls
-- back to the last update. Transfers left in transit keep stock_out false:
-- their stock is still at the origin, and receiving them takes it from
-- there first.
UPDATE "inventory_transfer_items" i
SET "quantity_dispatched" = i."quantity", "quantity_received" = i."quantity"
FROM "inventory_transfers" t
WHERE t."id" = i."transfer_id" AND t."status" = 'completed';--> statement-breakpoint
UPDATE "inventory_transfers"
SET "stock_out" = true,
    "completed_at" = coalesce("completed_at", "updated_at"),
    "dispatched_at" = coalesce("dispatched_at", "completed_at", "updated_at")
WHERE "status" = 'completed';
