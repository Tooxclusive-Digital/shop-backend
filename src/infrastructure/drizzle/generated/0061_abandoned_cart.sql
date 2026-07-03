ALTER TABLE "carts"
  ADD COLUMN IF NOT EXISTS "abandoned_at" timestamptz,
  ADD COLUMN IF NOT EXISTS "recovery_token" varchar(128),
  ADD COLUMN IF NOT EXISTS "recovery_token_expires_at" timestamptz,
  ADD COLUMN IF NOT EXISTS "recovery_sent_at" timestamptz;

CREATE INDEX IF NOT EXISTS "carts_abandoned_at_idx"
  ON "carts" ("company_id", "abandoned_at");

CREATE UNIQUE INDEX IF NOT EXISTS "carts_recovery_token_uniq"
  ON "carts" ("recovery_token")
  WHERE "recovery_token" IS NOT NULL;
