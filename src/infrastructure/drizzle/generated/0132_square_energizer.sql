ALTER TABLE "subscription_plans" ADD COLUMN "google_product_id" text;--> statement-breakpoint
ALTER TABLE "subscription_plans" ADD COLUMN "google_monthly_base_plan_id" text;--> statement-breakpoint
ALTER TABLE "subscription_plans" ADD COLUMN "google_quarterly_base_plan_id" text;--> statement-breakpoint
ALTER TABLE "subscription_plans" ADD COLUMN "google_semiannual_base_plan_id" text;--> statement-breakpoint
ALTER TABLE "subscription_plans" ADD COLUMN "google_annual_base_plan_id" text;