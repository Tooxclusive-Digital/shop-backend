ALTER TABLE "expenses" ADD COLUMN IF NOT EXISTS "covers_from" date;--> statement-breakpoint
ALTER TABLE "expenses" ADD COLUMN IF NOT EXISTS "covers_to" date;
