ALTER TABLE "stores" ADD COLUMN IF NOT EXISTS "storefront_paused_at" timestamp;--> statement-breakpoint
ALTER TABLE "stores" ADD COLUMN IF NOT EXISTS "shows_samples" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "storefront_themes" ADD COLUMN IF NOT EXISTS "sample_store_id" uuid CONSTRAINT "storefront_themes_sample_store_id_stores_id_fk" REFERENCES "public"."stores"("id") ON DELETE set null;--> statement-breakpoint
ALTER TABLE "storefront_themes" ADD COLUMN IF NOT EXISTS "demo_url" text;