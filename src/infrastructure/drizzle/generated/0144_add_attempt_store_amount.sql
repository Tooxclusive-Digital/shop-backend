ALTER TABLE "checkout_payment_attempts" ADD COLUMN "store_amount_minor" bigint;--> statement-breakpoint
ALTER TABLE "checkout_payment_attempts" ADD COLUMN "store_currency" varchar(8);--> statement-breakpoint
ALTER TABLE "checkout_payment_attempts" ADD COLUMN "fx_rate" numeric(24, 12);