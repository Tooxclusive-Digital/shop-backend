ALTER TABLE "storefront_themes" ADD COLUMN "display_name" text;--> statement-breakpoint
ALTER TABLE "storefront_themes" ADD COLUMN "description" text;--> statement-breakpoint
ALTER TABLE "storefront_themes" ADD COLUMN "preview_image_url" text;--> statement-breakpoint
ALTER TABLE "storefront_themes" ADD COLUMN "is_premium" boolean DEFAULT false NOT NULL;