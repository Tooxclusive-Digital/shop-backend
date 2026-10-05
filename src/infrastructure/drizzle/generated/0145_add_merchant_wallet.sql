CREATE TABLE "merchant_wallet_entries" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"store_id" uuid,
	"kind" varchar(24) NOT NULL,
	"amount_minor" bigint NOT NULL,
	"currency" varchar(8) NOT NULL,
	"status" varchar(16) DEFAULT 'held' NOT NULL,
	"available_at" timestamp with time zone,
	"order_id" uuid,
	"payment_id" uuid,
	"payout_id" uuid,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "payouts" ALTER COLUMN "provider_payout_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "payouts" ALTER COLUMN "subaccount_code" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "payouts" ADD COLUMN "transfer_reference" varchar(64);--> statement-breakpoint
ALTER TABLE "payouts" ADD COLUMN "transfer_code" varchar(64);--> statement-breakpoint
ALTER TABLE "payouts" ADD COLUMN "recipient_code" varchar(64);--> statement-breakpoint
ALTER TABLE "payouts" ADD COLUMN "approved_by" text;--> statement-breakpoint
ALTER TABLE "payouts" ADD COLUMN "approved_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "payouts" ADD COLUMN "failure_reason" text;--> statement-breakpoint
ALTER TABLE "merchant_wallet_entries" ADD CONSTRAINT "merchant_wallet_entries_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "merchant_wallet_entries" ADD CONSTRAINT "merchant_wallet_entries_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "merchant_wallet_entries" ADD CONSTRAINT "merchant_wallet_entries_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "merchant_wallet_entries" ADD CONSTRAINT "merchant_wallet_entries_payment_id_payments_id_fk" FOREIGN KEY ("payment_id") REFERENCES "public"."payments"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "merchant_wallet_entries" ADD CONSTRAINT "merchant_wallet_entries_payout_id_payouts_id_fk" FOREIGN KEY ("payout_id") REFERENCES "public"."payouts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "merchant_wallet_entries_payment_kind_uq" ON "merchant_wallet_entries" USING btree ("payment_id","kind");--> statement-breakpoint
CREATE INDEX "merchant_wallet_entries_company_status_idx" ON "merchant_wallet_entries" USING btree ("company_id","status");--> statement-breakpoint
CREATE INDEX "merchant_wallet_entries_payout_idx" ON "merchant_wallet_entries" USING btree ("payout_id");--> statement-breakpoint
CREATE INDEX "merchant_wallet_entries_order_idx" ON "merchant_wallet_entries" USING btree ("order_id");--> statement-breakpoint
CREATE UNIQUE INDEX "payouts_transfer_reference_uq" ON "payouts" USING btree ("transfer_reference");