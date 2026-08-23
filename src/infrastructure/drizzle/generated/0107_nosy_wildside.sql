ALTER TYPE "public"."billing_cycle" ADD VALUE 'quarterly' BEFORE 'annual';--> statement-breakpoint
ALTER TYPE "public"."billing_cycle" ADD VALUE 'semiannual' BEFORE 'annual';--> statement-breakpoint
ALTER TABLE "subscription_plans" ADD COLUMN "quarterly_price_ngn" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "subscription_plans" ADD COLUMN "semiannual_price_ngn" integer DEFAULT 0 NOT NULL;