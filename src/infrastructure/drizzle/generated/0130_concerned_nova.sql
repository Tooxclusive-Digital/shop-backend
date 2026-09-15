CREATE TABLE "product_specs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"group" varchar(100),
	"key" varchar(100) NOT NULL,
	"label" varchar(255) NOT NULL,
	"value" text NOT NULL,
	"unit" varchar(32),
	"position" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	"deleted_at" timestamp
);
--> statement-breakpoint
ALTER TABLE "product_specs" ADD CONSTRAINT "product_specs_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_specs" ADD CONSTRAINT "product_specs_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "product_specs_product_key_uq" ON "product_specs" USING btree ("product_id","key") WHERE "product_specs"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX "product_specs_product_group_position_idx" ON "product_specs" USING btree ("product_id","group","position");--> statement-breakpoint
CREATE INDEX "product_specs_company_idx" ON "product_specs" USING btree ("company_id");