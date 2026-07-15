CREATE TABLE "quote_branding" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"store_id" uuid,
	"banner_url" text,
	"alt_payment_method" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "quote_requests" ADD COLUMN "payment_terms" text;--> statement-breakpoint
ALTER TABLE "quote_branding" ADD CONSTRAINT "quote_branding_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "quote_branding_company_store_idx" ON "quote_branding" USING btree ("company_id","store_id");