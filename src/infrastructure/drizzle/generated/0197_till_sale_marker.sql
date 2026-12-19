ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "sold_at_till" boolean DEFAULT false NOT NULL;--> statement-breakpoint
-- Every order rung up at a till so far. The till's takings read this from
-- now on, so a till sale's channel can be put right without losing it.
UPDATE "orders" SET "sold_at_till" = true WHERE "channel" = 'pos';
