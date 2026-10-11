CREATE TABLE "payout_items" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"payout_id" uuid NOT NULL,
	"payment_id" uuid,
	"reference" varchar(128) NOT NULL,
	"channel" varchar(32),
	"paid_at" timestamp with time zone,
	"amount_minor" bigint NOT NULL,
	"paystack_fee_minor" bigint,
	"platform_fee_minor" bigint,
	"merchant_minor" bigint,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "payouts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"provider" varchar(16) NOT NULL,
	"provider_payout_id" bigint NOT NULL,
	"subaccount_code" varchar(64) NOT NULL,
	"status" varchar(16) NOT NULL,
	"currency" varchar(8) NOT NULL,
	"settlement_date" timestamp with time zone,
	"paid_out_minor" bigint NOT NULL,
	"sales_minor" bigint NOT NULL,
	"paystack_fee_minor" bigint NOT NULL,
	"platform_fee_minor" bigint NOT NULL,
	"deductions_minor" bigint,
	"item_count" integer NOT NULL,
	"unmatched_minor" bigint NOT NULL,
	"raw" jsonb,
	"synced_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "payout_items" ADD CONSTRAINT "payout_items_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payout_items" ADD CONSTRAINT "payout_items_payout_id_payouts_id_fk" FOREIGN KEY ("payout_id") REFERENCES "public"."payouts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payout_items" ADD CONSTRAINT "payout_items_payment_id_payments_id_fk" FOREIGN KEY ("payment_id") REFERENCES "public"."payments"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payouts" ADD CONSTRAINT "payouts_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "payout_items_payout_ref_uq" ON "payout_items" USING btree ("payout_id","reference");--> statement-breakpoint
CREATE INDEX "payout_items_company_ref_idx" ON "payout_items" USING btree ("company_id","reference");--> statement-breakpoint
CREATE INDEX "payout_items_payment_idx" ON "payout_items" USING btree ("payment_id");--> statement-breakpoint
CREATE UNIQUE INDEX "payouts_provider_payout_uq" ON "payouts" USING btree ("provider","provider_payout_id");--> statement-breakpoint
CREATE INDEX "payouts_company_date_idx" ON "payouts" USING btree ("company_id","settlement_date");