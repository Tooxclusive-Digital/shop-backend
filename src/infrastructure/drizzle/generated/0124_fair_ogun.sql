ALTER TABLE "payments" ADD COLUMN "platform_fee_minor" bigint;--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "gateway_fee_minor" bigint;--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "merchant_settled_minor" bigint;--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "settlement_model" text;
