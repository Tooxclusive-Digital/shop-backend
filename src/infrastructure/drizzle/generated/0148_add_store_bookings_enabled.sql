ALTER TABLE "stores" ADD COLUMN "bookings_enabled" boolean DEFAULT false NOT NULL;--> statement-breakpoint
-- Backfill: a store that already has services takes bookings.
UPDATE "stores" SET "bookings_enabled" = true
WHERE "deleted_at" IS NULL
  AND EXISTS (
    SELECT 1 FROM "services" sv
    WHERE sv."store_id" = "stores"."id" AND sv."deleted_at" IS NULL
  );--> statement-breakpoint
-- So does the only store of a company that had bookings turned on.
UPDATE "stores" s SET "bookings_enabled" = true
FROM "company_subscriptions" cs
WHERE cs."company_id" = s."company_id"
  AND cs."bookings_enabled" = true
  AND s."deleted_at" IS NULL
  AND (
    SELECT count(*) FROM "stores" s2
    WHERE s2."company_id" = s."company_id" AND s2."deleted_at" IS NULL
  ) = 1;
