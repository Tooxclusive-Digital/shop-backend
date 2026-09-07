-- Re-runnable, like 0119: these may already exist on a database where the
-- columns were added by hand while the migration ledger was out of step.
ALTER TABLE "product_variants" ADD COLUMN IF NOT EXISTS "cost_price" numeric(10, 2);--> statement-breakpoint
ALTER TABLE "order_items" ADD COLUMN IF NOT EXISTS "unit_cost" numeric(12, 2);
