DROP INDEX "cart_items_cart_variant_uniq";--> statement-breakpoint
ALTER TABLE "bundle_components" ADD COLUMN "allowed_variant_ids" uuid[];--> statement-breakpoint
ALTER TABLE "bundle_settings" ADD COLUMN "price_mode" text DEFAULT 'discount' NOT NULL;--> statement-breakpoint
ALTER TABLE "bundle_settings" ADD COLUMN "fixed_price" numeric(12, 2);--> statement-breakpoint
ALTER TABLE "bundle_settings" ADD COLUMN "shared_options" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "cart_items_cart_variant_uniq" ON "cart_items" USING btree ("cart_id","variant_id") WHERE ("cart_items"."metadata" -> 'bundleSelections') IS NULL;