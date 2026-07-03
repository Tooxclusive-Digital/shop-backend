CREATE TABLE "loyalty_settings" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"earn_rate" integer DEFAULT 1 NOT NULL,
	"earn_amount" integer DEFAULT 100 NOT NULL,
	"point_value_minor" integer DEFAULT 1000 NOT NULL,
	"min_redemption_points" integer DEFAULT 50 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now(),
	"updated_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE "loyalty_ledger" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"customer_id" uuid NOT NULL,
	"points" integer NOT NULL,
	"type" text NOT NULL,
	"reference_id" uuid,
	"reference_type" text,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE "loyalty_balances" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"customer_id" uuid NOT NULL,
	"points" integer DEFAULT 0 NOT NULL,
	"lifetime_earned" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
ALTER TABLE "loyalty_settings" ADD CONSTRAINT "loyalty_settings_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "loyalty_settings_company_unique" ON "loyalty_settings" USING btree ("company_id");--> statement-breakpoint
CREATE INDEX "loyalty_ledger_customer_idx" ON "loyalty_ledger" USING btree ("company_id","customer_id","created_at");--> statement-breakpoint
CREATE INDEX "loyalty_ledger_order_earn_idx" ON "loyalty_ledger" USING btree ("company_id","reference_id","type");--> statement-breakpoint
CREATE UNIQUE INDEX "loyalty_balances_customer_unique" ON "loyalty_balances" USING btree ("company_id","customer_id");--> statement-breakpoint
CREATE INDEX "loyalty_balances_company_idx" ON "loyalty_balances" USING btree ("company_id");