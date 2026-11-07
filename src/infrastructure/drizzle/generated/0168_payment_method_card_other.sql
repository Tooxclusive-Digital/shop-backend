ALTER TYPE "public"."payment_method" ADD VALUE IF NOT EXISTS 'card_manual';--> statement-breakpoint
ALTER TYPE "public"."payment_method" ADD VALUE IF NOT EXISTS 'other';