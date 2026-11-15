ALTER TABLE "storefront_sessions" ADD COLUMN "country" varchar(2);--> statement-breakpoint
ALTER TABLE "storefront_sessions" ADD COLUMN "region" text;--> statement-breakpoint
ALTER TABLE "storefront_sessions" ADD COLUMN "city" text;--> statement-breakpoint
ALTER TABLE "storefront_sessions" ADD COLUMN "latitude" double precision;--> statement-breakpoint
ALTER TABLE "storefront_sessions" ADD COLUMN "longitude" double precision;