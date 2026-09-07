ALTER TABLE "taxes" ADD COLUMN "apply_to_website" boolean;--> statement-breakpoint
ALTER TABLE "taxes" ADD COLUMN "apply_to_pos" boolean DEFAULT true;--> statement-breakpoint
-- Backfill so no merchant's behaviour changes on deploy.
--
-- apply_to_website carries over whatever checkout.charge_tax said for
-- that company, and only for the row that was actually being used — the
-- active default. Every other row stays NULL, which reads as off.
--
-- A company with no seeded setting row reads as false, matching
-- getSetting returning null and the old code treating that as off.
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
  AND t."is_active" = true;--> statement-breakpoint
-- Every other row explicitly off for the website. apply_to_pos keeps its
-- column default of true, matching today, where the till applies the
-- default tax unconditionally.
UPDATE "taxes"
SET "apply_to_website" = false
WHERE "apply_to_website" IS NULL;

