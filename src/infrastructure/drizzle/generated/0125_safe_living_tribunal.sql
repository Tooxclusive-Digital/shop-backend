CREATE TABLE "bank_accounts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"store_id" uuid,
	"label" text DEFAULT 'Bank Account' NOT NULL,
	"account_name" text NOT NULL,
	"account_number" text NOT NULL,
	"bank_name" text NOT NULL,
	"country" text,
	"bank_code" text,
	"verified_at" timestamp with time zone,
	"usable_for_invoice" boolean DEFAULT true NOT NULL,
	"usable_for_checkout" boolean DEFAULT false NOT NULL,
	"is_payout_account" boolean DEFAULT false NOT NULL,
	"instructions" text,
	"require_proof" boolean DEFAULT true NOT NULL,
	"tin" text,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DROP TABLE "store_bank_transfer_details" CASCADE;--> statement-breakpoint
ALTER TABLE "bank_accounts" ADD CONSTRAINT "bank_accounts_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_accounts" ADD CONSTRAINT "bank_accounts_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "bank_accounts_company_idx" ON "bank_accounts" USING btree ("company_id");--> statement-breakpoint
CREATE INDEX "bank_accounts_store_idx" ON "bank_accounts" USING btree ("store_id");--> statement-breakpoint
CREATE INDEX "bank_accounts_company_payout_idx" ON "bank_accounts" USING btree ("company_id","is_payout_account");