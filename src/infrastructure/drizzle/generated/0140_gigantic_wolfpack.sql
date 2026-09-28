CREATE TABLE "shipping_option_weight_tiers" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"shipping_option_id" uuid NOT NULL,
	"min_weight_grams" integer DEFAULT 0 NOT NULL,
	"max_weight_grams" integer,
	"amount" numeric(12, 2) NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "shipping_options" ADD COLUMN "pricing_mode" "shipping_rate_calc" DEFAULT 'flat' NOT NULL;--> statement-breakpoint
ALTER TABLE "shipping_options" ADD COLUMN "free_shipping_threshold" numeric(12, 2);--> statement-breakpoint
ALTER TABLE "shipping_option_weight_tiers" ADD CONSTRAINT "shipping_option_weight_tiers_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shipping_option_weight_tiers" ADD CONSTRAINT "shipping_option_weight_tiers_shipping_option_id_shipping_options_id_fk" FOREIGN KEY ("shipping_option_id") REFERENCES "public"."shipping_options"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "shipping_option_weight_tiers_company_idx" ON "shipping_option_weight_tiers" USING btree ("company_id");--> statement-breakpoint
CREATE INDEX "shipping_option_weight_tiers_option_idx" ON "shipping_option_weight_tiers" USING btree ("shipping_option_id");--> statement-breakpoint
CREATE INDEX "shipping_option_weight_tiers_option_sort_idx" ON "shipping_option_weight_tiers" USING btree ("shipping_option_id","sort_order");