ALTER TABLE "storefront_sessions" ADD COLUMN IF NOT EXISTS "source" text;--> statement-breakpoint
ALTER TABLE "storefront_sessions" ADD COLUMN IF NOT EXISTS "robot" varchar(16);