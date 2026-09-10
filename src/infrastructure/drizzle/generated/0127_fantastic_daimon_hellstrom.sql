ALTER TABLE "bank_accounts" ADD COLUMN "paystack_subaccount_code" text;--> statement-breakpoint
ALTER TABLE "bank_accounts" ADD COLUMN "percentage_charge" numeric;--> statement-breakpoint
ALTER TABLE "bank_accounts" ADD COLUMN "payout_details_changed_at" timestamp with time zone;