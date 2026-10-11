ALTER TYPE "public"."billing_provider" ADD VALUE 'google';--> statement-breakpoint
ALTER TABLE "company_subscriptions" ADD COLUMN "google_purchase_token" text;--> statement-breakpoint
ALTER TABLE "company_subscriptions" ADD COLUMN "google_order_id" text;--> statement-breakpoint
ALTER TABLE "subscription_invoices" ADD COLUMN "google_order_id" text;--> statement-breakpoint
CREATE UNIQUE INDEX "company_subscriptions_google_purchase_token_uq" ON "company_subscriptions" USING btree ("google_purchase_token");--> statement-breakpoint
CREATE UNIQUE INDEX "subscription_invoices_google_order_unique" ON "subscription_invoices" USING btree ("google_order_id");