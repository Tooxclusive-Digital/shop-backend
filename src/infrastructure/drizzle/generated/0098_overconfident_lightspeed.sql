CREATE TABLE "product_variant_option_values" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"variant_id" uuid NOT NULL,
	"option_value_id" uuid NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "product_images" ADD COLUMN "option_value_id" uuid;--> statement-breakpoint
ALTER TABLE "product_variant_option_values" ADD CONSTRAINT "product_variant_option_values_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_variant_option_values" ADD CONSTRAINT "product_variant_option_values_variant_id_product_variants_id_fk" FOREIGN KEY ("variant_id") REFERENCES "public"."product_variants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_variant_option_values" ADD CONSTRAINT "product_variant_option_values_option_value_id_product_option_values_id_fk" FOREIGN KEY ("option_value_id") REFERENCES "public"."product_option_values"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "variant_option_values_variant_option_unique" ON "product_variant_option_values" USING btree ("variant_id","option_value_id");--> statement-breakpoint
CREATE INDEX "idx_variant_option_values_variant" ON "product_variant_option_values" USING btree ("variant_id");--> statement-breakpoint
CREATE INDEX "idx_variant_option_values_option_value" ON "product_variant_option_values" USING btree ("option_value_id");--> statement-breakpoint
ALTER TABLE "product_images" ADD CONSTRAINT "product_images_option_value_id_product_option_values_id_fk" FOREIGN KEY ("option_value_id") REFERENCES "public"."product_option_values"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_product_images_option_value" ON "product_images" USING btree ("company_id","product_id","option_value_id");--> statement-breakpoint
ALTER TABLE "product_images" ADD CONSTRAINT "chk_product_images_variant_xor_option_value" CHECK (NOT ("product_images"."variant_id" IS NOT NULL AND "product_images"."option_value_id" IS NOT NULL));