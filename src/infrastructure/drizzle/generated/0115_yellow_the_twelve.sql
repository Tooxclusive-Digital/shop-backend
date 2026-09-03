CREATE TABLE "product_colors" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"name" varchar(255) NOT NULL,
	"hex" varchar(7) NOT NULL,
	"image_url" text,
	"position" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	"deleted_at" timestamp
);
--> statement-breakpoint
ALTER TABLE "product_option_values" ADD COLUMN "product_color_id" uuid;--> statement-breakpoint
ALTER TABLE "product_colors" ADD CONSTRAINT "product_colors_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "product_colors_company_name_uq" ON "product_colors" USING btree ("company_id",lower("name")) WHERE "product_colors"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX "product_colors_company_idx" ON "product_colors" USING btree ("company_id");--> statement-breakpoint
ALTER TABLE "product_option_values" ADD CONSTRAINT "product_option_values_product_color_id_product_colors_id_fk" FOREIGN KEY ("product_color_id") REFERENCES "public"."product_colors"("id") ON DELETE set null ON UPDATE no action;