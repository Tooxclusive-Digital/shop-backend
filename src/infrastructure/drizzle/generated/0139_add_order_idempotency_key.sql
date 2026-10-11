ALTER TABLE "orders" ADD COLUMN "idempotency_key" uuid;--> statement-breakpoint
CREATE UNIQUE INDEX "orders_company_idempotency_key_unique" ON "orders" USING btree ("company_id","idempotency_key");