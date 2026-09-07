-- Every statement here is re-runnable.
--
-- An earlier draft of this file was applied before it was regenerated, so
-- some databases already have the columns. Without IF NOT EXISTS the
-- re-run aborts on "column already exists" — and because drizzle applies
-- migrations in order, every later migration is blocked behind it.
--
-- 1) Columns.
ALTER TABLE "taxes" ADD COLUMN IF NOT EXISTS "apply_to_website" boolean;
--> statement-breakpoint
ALTER TABLE "taxes" ADD COLUMN IF NOT EXISTS "apply_to_pos" boolean DEFAULT true;--> statement-breakpoint

-- 2) Backfill BEFORE the unique indexes are created.
--
-- Order matters: apply_to_pos defaults to true on every existing row, so
-- a store with two active taxes would violate taxes_store_pos_uq the
-- moment the index is built. The same is true of the website flag once
-- it is set. Both are resolved to a single winner per store first.

-- 2a) Website: carry over whatever checkout.charge_tax said for that
-- company, but only for the row that was actually being used — the
-- active default. A company with no seeded setting reads as false,
-- matching getSetting returning null and the old code treating that as
-- off. Every other row stays NULL, which also reads as off.
UPDATE "taxes" t
SET "apply_to_website" = COALESCE(
  (
    SELECT cs."value" = 'true'::jsonb
    FROM "company_settings" cs
    WHERE cs."company_id" = t."company_id"
      AND cs."key" = 'checkout.charge_tax'
    LIMIT 1
  ),
  false
)
WHERE t."is_default" = true
  AND t."is_active" = true
  -- Only rows that have never been decided. On a re-run this must not
  -- overwrite a choice the merchant has since made in the admin.
  AND t."apply_to_website" IS NULL;--> statement-breakpoint

-- 2b) Everything else explicitly off for the website.
UPDATE "taxes"
SET "apply_to_website" = false
WHERE "apply_to_website" IS NULL;--> statement-breakpoint

-- 2c) POS: keep exactly one active tax per store. The old code took the
-- active default (or whatever the planner returned first when there was
-- none), so the default wins and the newest breaks a tie — the same
-- precedence the queries now use. Everything else is switched off, which
-- changes nothing: only one was ever being applied.
UPDATE "taxes" t
SET "apply_to_pos" = false
WHERE t."is_active" = true
  AND t."apply_to_pos" = true
  AND t."id" <> (
    SELECT w."id"
    FROM "taxes" w
    WHERE w."company_id" = t."company_id"
      AND w."is_active" = true
      AND w."apply_to_pos" = true
      AND w."store_id" IS NOT DISTINCT FROM t."store_id"
    ORDER BY w."is_default" DESC, w."created_at" DESC
    LIMIT 1
  );--> statement-breakpoint

-- 3) Now the constraints hold, so build the indexes.
CREATE UNIQUE INDEX IF NOT EXISTS "taxes_store_website_uq" ON "taxes" USING btree ("company_id","store_id") WHERE "taxes"."apply_to_website" = true AND "taxes"."is_active" = true;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "taxes_store_pos_uq" ON "taxes" USING btree ("company_id","store_id") WHERE "taxes"."apply_to_pos" = true AND "taxes"."is_active" = true;
