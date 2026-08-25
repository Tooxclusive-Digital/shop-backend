CREATE TYPE "public"."billing_provider" AS ENUM('paystack', 'apple');--> statement-breakpoint
ALTER TABLE "subscription_plans" ADD COLUMN "apple_monthly_product_id" text;--> statement-breakpoint
ALTER TABLE "subscription_plans" ADD COLUMN "apple_quarterly_product_id" text;--> statement-breakpoint
ALTER TABLE "subscription_plans" ADD COLUMN "apple_semiannual_product_id" text;--> statement-breakpoint
ALTER TABLE "subscription_plans" ADD COLUMN "apple_annual_product_id" text;--> statement-breakpoint
ALTER TABLE "company_subscriptions" ADD COLUMN "billing_provider" "billing_provider" DEFAULT 'paystack' NOT NULL;--> statement-breakpoint
ALTER TABLE "company_subscriptions" ADD COLUMN "apple_original_transaction_id" text;--> statement-breakpoint
ALTER TABLE "company_subscriptions" ADD COLUMN "apple_transaction_id" text;--> statement-breakpoint
ALTER TABLE "subscription_invoices" ADD COLUMN "apple_transaction_id" text;--> statement-breakpoint
CREATE UNIQUE INDEX "company_subscriptions_apple_original_txn_uq" ON "company_subscriptions" USING btree ("apple_original_transaction_id");--> statement-breakpoint
CREATE UNIQUE INDEX "subscription_invoices_apple_txn_unique" ON "subscription_invoices" USING btree ("apple_transaction_id");