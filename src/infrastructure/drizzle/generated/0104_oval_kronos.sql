CREATE TABLE "subscription_invoice_counters" (
	"id" uuid PRIMARY KEY NOT NULL,
	"year" integer NOT NULL,
	"next_number" integer DEFAULT 1 NOT NULL
);
--> statement-breakpoint
ALTER TABLE "subscription_invoices" ADD COLUMN "number" text;--> statement-breakpoint
CREATE UNIQUE INDEX "subscription_invoice_counters_year_idx" ON "subscription_invoice_counters" USING btree ("year");