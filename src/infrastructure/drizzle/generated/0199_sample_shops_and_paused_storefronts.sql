ALTER TABLE "stores" ADD COLUMN "storefront_paused_at" timestamp;--> statement-breakpoint
ALTER TABLE "stores" ADD COLUMN "shows_samples" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "storefront_themes" ADD COLUMN "sample_store_id" uuid;--> statement-breakpoint
ALTER TABLE "storefront_themes" ADD COLUMN "demo_url" text;--> statement-breakpoint
ALTER TABLE "storefront_themes" ADD CONSTRAINT "storefront_themes_sample_store_id_stores_id_fk" FOREIGN KEY ("sample_store_id") REFERENCES "public"."stores"("id") ON DELETE set null ON UPDATE no action;