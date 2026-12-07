ALTER TYPE "public"."payment_method" ADD VALUE 'exchange_credit';--> statement-breakpoint
DROP INDEX "invoices_company_order_type_uq";--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "credited_invoice_id" uuid;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_credited_invoice_id_invoices_id_fk" FOREIGN KEY ("credited_invoice_id") REFERENCES "public"."invoices"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "invoices_credited_invoice_idx" ON "invoices" USING btree ("credited_invoice_id");--> statement-breakpoint
CREATE UNIQUE INDEX "invoices_company_order_type_uq" ON "invoices" USING btree ("company_id","order_id","type") WHERE "invoices"."type" = 'invoice';