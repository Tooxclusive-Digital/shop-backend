CREATE TABLE "product_option_value_images" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"option_value_id" uuid NOT NULL,
	"image_id" uuid NOT NULL,
	"position" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	"deleted_at" timestamp
);
--> statement-breakpoint
ALTER TABLE "product_option_value_images" ADD CONSTRAINT "product_option_value_images_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_option_value_images" ADD CONSTRAINT "product_option_value_images_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_option_value_images" ADD CONSTRAINT "product_option_value_images_option_value_id_product_option_values_id_fk" FOREIGN KEY ("option_value_id") REFERENCES "public"."product_option_values"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_option_value_images" ADD CONSTRAINT "product_option_value_images_image_id_product_images_id_fk" FOREIGN KEY ("image_id") REFERENCES "public"."product_images"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "product_option_value_images_value_image_uq" ON "product_option_value_images" USING btree ("option_value_id","image_id") WHERE "product_option_value_images"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX "product_option_value_images_product_value_position_idx" ON "product_option_value_images" USING btree ("product_id","option_value_id","position");--> statement-breakpoint
CREATE INDEX "product_option_value_images_company_idx" ON "product_option_value_images" USING btree ("company_id");