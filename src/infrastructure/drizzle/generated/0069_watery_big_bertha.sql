CREATE TABLE "discount_codes" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"store_id" uuid NOT NULL,
	"code" varchar(64) NOT NULL,
	"description" text,
	"type" varchar(16) NOT NULL,
	"value" numeric(12, 2),
	"currency" varchar(10) DEFAULT 'NGN' NOT NULL,
	"minimum_purchase_amount" numeric(12, 2),
	"max_discount_amount" numeric(12, 2),
	"usage_limit_total" integer,
	"usage_limit_per_customer" integer DEFAULT 1 NOT NULL,
	"times_redeemed" integer DEFAULT 0 NOT NULL,
	"eligibility" varchar(32) DEFAULT 'all' NOT NULL,
	"starts_at" timestamp with time zone,
	"ends_at" timestamp with time zone,
	"is_active" boolean DEFAULT true NOT NULL,
	"metadata" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "discount_code_redemptions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"store_id" uuid NOT NULL,
	"discount_code_id" uuid NOT NULL,
	"cart_id" uuid,
	"checkout_id" uuid,
	"order_id" uuid,
	"customer_id" uuid,
	"guest_token" varchar(255),
	"discount_amount" numeric(12, 2) NOT NULL,
	"status" varchar(16) DEFAULT 'reserved' NOT NULL,
	"redeemed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "carts" ADD COLUMN "applied_discount_code_id" uuid;--> statement-breakpoint
ALTER TABLE "checkouts" ADD COLUMN "applied_discount_code_id" uuid;--> statement-breakpoint
ALTER TABLE "discount_codes" ADD CONSTRAINT "discount_codes_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "discount_codes" ADD CONSTRAINT "discount_codes_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "discount_code_redemptions" ADD CONSTRAINT "discount_code_redemptions_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "discount_code_redemptions" ADD CONSTRAINT "discount_code_redemptions_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "discount_code_redemptions" ADD CONSTRAINT "discount_code_redemptions_discount_code_id_discount_codes_id_fk" FOREIGN KEY ("discount_code_id") REFERENCES "public"."discount_codes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "discount_code_redemptions" ADD CONSTRAINT "discount_code_redemptions_cart_id_carts_id_fk" FOREIGN KEY ("cart_id") REFERENCES "public"."carts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "discount_code_redemptions" ADD CONSTRAINT "discount_code_redemptions_checkout_id_checkouts_id_fk" FOREIGN KEY ("checkout_id") REFERENCES "public"."checkouts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "discount_code_redemptions" ADD CONSTRAINT "discount_code_redemptions_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "discount_code_redemptions" ADD CONSTRAINT "discount_code_redemptions_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "discount_codes_company_idx" ON "discount_codes" USING btree ("company_id");--> statement-breakpoint
CREATE INDEX "discount_codes_store_idx" ON "discount_codes" USING btree ("store_id");--> statement-breakpoint
CREATE UNIQUE INDEX "discount_codes_store_code_unique" ON "discount_codes" USING btree ("store_id","code");--> statement-breakpoint
CREATE INDEX "discount_codes_active_dates_idx" ON "discount_codes" USING btree ("store_id","is_active","starts_at","ends_at");--> statement-breakpoint
CREATE INDEX "discount_code_redemptions_company_idx" ON "discount_code_redemptions" USING btree ("company_id");--> statement-breakpoint
CREATE INDEX "discount_code_redemptions_code_idx" ON "discount_code_redemptions" USING btree ("discount_code_id");--> statement-breakpoint
CREATE INDEX "discount_code_redemptions_customer_idx" ON "discount_code_redemptions" USING btree ("customer_id");--> statement-breakpoint
CREATE INDEX "discount_code_redemptions_guest_idx" ON "discount_code_redemptions" USING btree ("guest_token");--> statement-breakpoint
CREATE UNIQUE INDEX "discount_code_redemptions_cart_code_unique" ON "discount_code_redemptions" USING btree ("cart_id","discount_code_id");--> statement-breakpoint
CREATE INDEX "carts_applied_discount_code_idx" ON "carts" USING btree ("company_id","applied_discount_code_id");--> statement-breakpoint
CREATE INDEX "checkouts_company_discount_code_idx" ON "checkouts" USING btree ("company_id","applied_discount_code_id");