CREATE TYPE "public"."sales_channel" AS ENUM('storefront', 'pos');--> statement-breakpoint
CREATE TABLE "product_channels" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"channel" "sales_channel" NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "product_channels" ADD CONSTRAINT "product_channels_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_channels" ADD CONSTRAINT "product_channels_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "product_channels_unique" ON "product_channels" USING btree ("product_id","channel");--> statement-breakpoint
CREATE INDEX "product_channels_company_idx" ON "product_channels" USING btree ("company_id");--> statement-breakpoint
CREATE INDEX "product_channels_company_channel_idx" ON "product_channels" USING btree ("company_id","channel");