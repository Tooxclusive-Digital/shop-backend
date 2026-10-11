-- Receipt numbering moves from per-company to per-store. Existing receipts
-- are unused, so both tables are cleared and numbering restarts at
-- RCT-000001 for every store; the NOT NULL store_id columns below can't
-- be added to non-empty tables anyway. Receipts for past payments are
-- re-created on demand the next time one is viewed or printed.
DELETE FROM "payment_receipts";--> statement-breakpoint
DELETE FROM "receipt_counters";--> statement-breakpoint
DROP INDEX "payment_receipts_company_receipt_number_uq";--> statement-breakpoint
DROP INDEX "receipt_counters_company_uq";--> statement-breakpoint
ALTER TABLE "payment_receipts" ADD COLUMN "store_id" uuid NOT NULL;--> statement-breakpoint
ALTER TABLE "receipt_counters" ADD COLUMN "store_id" uuid NOT NULL;--> statement-breakpoint
ALTER TABLE "payment_receipts" ADD CONSTRAINT "payment_receipts_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "receipt_counters" ADD CONSTRAINT "receipt_counters_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "payment_receipts_company_store_receipt_number_uq" ON "payment_receipts" USING btree ("company_id","store_id","receipt_number");--> statement-breakpoint
CREATE UNIQUE INDEX "receipt_counters_company_store_uq" ON "receipt_counters" USING btree ("company_id","store_id");