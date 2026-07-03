-- Loyalty Settings (one row per company)
CREATE TABLE IF NOT EXISTS "loyalty_settings" (
  "id" uuid PRIMARY KEY NOT NULL,
  "company_id" uuid NOT NULL REFERENCES "companies"("id") ON DELETE CASCADE,
  "enabled" boolean NOT NULL DEFAULT true,
  "earn_rate" integer NOT NULL DEFAULT 1,
  "earn_amount" integer NOT NULL DEFAULT 100,
  "point_value_minor" integer NOT NULL DEFAULT 1000,
  "min_redemption_points" integer NOT NULL DEFAULT 50,
  "created_at" timestamp with time zone DEFAULT now(),
  "updated_at" timestamp with time zone DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS "loyalty_settings_company_unique" ON "loyalty_settings" ("company_id");

-- Loyalty Ledger (append-only event log)
CREATE TABLE IF NOT EXISTS "loyalty_ledger" (
  "id" uuid PRIMARY KEY NOT NULL,
  "company_id" uuid NOT NULL,
  "customer_id" uuid NOT NULL,
  "points" integer NOT NULL,
  "type" text NOT NULL,
  "reference_id" uuid,
  "reference_type" text,
  "note" text,
  "created_at" timestamp with time zone DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "loyalty_ledger_customer_idx" ON "loyalty_ledger" ("company_id", "customer_id", "created_at");
CREATE INDEX IF NOT EXISTS "loyalty_ledger_order_earn_idx" ON "loyalty_ledger" ("company_id", "reference_id", "type");

-- Loyalty Balances (materialised for O(1) lookups)
CREATE TABLE IF NOT EXISTS "loyalty_balances" (
  "id" uuid PRIMARY KEY NOT NULL,
  "company_id" uuid NOT NULL,
  "customer_id" uuid NOT NULL,
  "points" integer NOT NULL DEFAULT 0,
  "lifetime_earned" integer NOT NULL DEFAULT 0,
  "updated_at" timestamp with time zone DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS "loyalty_balances_customer_unique" ON "loyalty_balances" ("company_id", "customer_id");
CREATE INDEX IF NOT EXISTS "loyalty_balances_company_idx" ON "loyalty_balances" ("company_id");
