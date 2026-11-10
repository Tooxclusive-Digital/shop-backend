CREATE TABLE "variant_links" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"from_variant_id" uuid NOT NULL,
	"to_variant_id" uuid NOT NULL,
	"to_store_id" uuid NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "inventory_transfer_items" ADD COLUMN "to_variant_id" uuid;--> statement-breakpoint
ALTER TABLE "inventory_transfer_items" ADD COLUMN "to_variant_created" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "variant_links" ADD CONSTRAINT "variant_links_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "variant_links" ADD CONSTRAINT "variant_links_from_variant_id_product_variants_id_fk" FOREIGN KEY ("from_variant_id") REFERENCES "public"."product_variants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "variant_links" ADD CONSTRAINT "variant_links_to_variant_id_product_variants_id_fk" FOREIGN KEY ("to_variant_id") REFERENCES "public"."product_variants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "variant_links" ADD CONSTRAINT "variant_links_to_store_id_stores_id_fk" FOREIGN KEY ("to_store_id") REFERENCES "public"."stores"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "variant_links_from_store_uq" ON "variant_links" USING btree ("from_variant_id","to_store_id");--> statement-breakpoint
CREATE INDEX "variant_links_to_variant_idx" ON "variant_links" USING btree ("to_variant_id");--> statement-breakpoint
CREATE INDEX "variant_links_company_idx" ON "variant_links" USING btree ("company_id");--> statement-breakpoint
ALTER TABLE "inventory_transfer_items" ADD CONSTRAINT "inventory_transfer_items_to_variant_id_product_variants_id_fk" FOREIGN KEY ("to_variant_id") REFERENCES "public"."product_variants"("id") ON DELETE set null ON UPDATE no action;