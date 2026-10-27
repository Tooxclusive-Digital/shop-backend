ALTER TABLE "subscription_plans" ADD COLUMN "paystack_quarterly_plan_code" text;--> statement-breakpoint
ALTER TABLE "subscription_plans" ADD COLUMN "paystack_semiannual_plan_code" text;--> statement-breakpoint
ALTER TABLE "company_subscriptions" ADD COLUMN "paystack_authorization_code" text;--> statement-breakpoint
CREATE UNIQUE INDEX "company_subscriptions_paystack_sub_code_uq" ON "company_subscriptions" USING btree ("paystack_subscription_code");