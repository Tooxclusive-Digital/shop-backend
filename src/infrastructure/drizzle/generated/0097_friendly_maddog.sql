ALTER TABLE "orders" ADD COLUMN "fulfilled_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "orders_company_fulfilled_idx" ON "orders" USING btree ("company_id","fulfilled_at");--> statement-breakpoint
CREATE INDEX "orders_company_store_fulfilled_idx" ON "orders" USING btree ("company_id","store_id","fulfilled_at");