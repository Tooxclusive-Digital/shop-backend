-- Enum types the migration chain REFERENCES but never CREATES.
--
-- 15 of the 34 pgEnum types declared in src/infrastructure/drizzle/schema/
-- have no CREATE TYPE in any migration. They exist on the live database only
-- because they were created out-of-band, so `drizzle-kit migrate` cannot
-- replay the chain into an empty database without them.
--
-- Values were read from the live database and cross-checked against the
-- pgEnum declarations in schema/enum.schema.ts.
--
-- NOTE: two types are seeded with only their ORIGINAL labels, because later
-- migrations add the rest via ALTER TYPE ... ADD VALUE and would fail on a
-- duplicate: product_type ('bundle' added by 0064) and company_role_enum
-- ('sales', 'marketing', 'warehouse_staff', 'inventory_manager', 'accountant'
-- added by 0070).
--
-- This bootstraps the e2e test database ONLY. It is not a migration and does
-- not touch the real schema. The underlying gap is reported separately — the
-- proper fix is a migration that creates these types.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'allocation_status') THEN
    CREATE TYPE "allocation_status" AS ENUM (
      'applied',
      'reversed'
    );
  END IF;
END$$;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'cart_channel') THEN
    CREATE TYPE "cart_channel" AS ENUM (
      'online',
      'pos'
    );
  END IF;
END$$;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'cart_owner_type') THEN
    CREATE TYPE "cart_owner_type" AS ENUM (
      'customer',
      'guest'
    );
  END IF;
END$$;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'cart_status') THEN
    CREATE TYPE "cart_status" AS ENUM (
      'active',
      'converted',
      'abandoned',
      'expired'
    );
  END IF;
END$$;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'company_role_enum') THEN
    CREATE TYPE "company_role_enum" AS ENUM (
      'owner',
      'manager',
      'staff',
      'support'
    );
  END IF;
END$$;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'customer_type') THEN
    CREATE TYPE "customer_type" AS ENUM (
      'individual',
      'business'
    );
  END IF;
END$$;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'invoice_status') THEN
    CREATE TYPE "invoice_status" AS ENUM (
      'draft',
      'issued',
      'partially_paid',
      'paid',
      'void'
    );
  END IF;
END$$;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'invoice_type') THEN
    CREATE TYPE "invoice_type" AS ENUM (
      'invoice',
      'credit_note'
    );
  END IF;
END$$;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'payment_method') THEN
    CREATE TYPE "payment_method" AS ENUM (
      'bank_transfer',
      'pos',
      'cash',
      'manual',
      'gateway'
    );
  END IF;
END$$;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'payment_status') THEN
    CREATE TYPE "payment_status" AS ENUM (
      'pending',
      'succeeded',
      'reversed'
    );
  END IF;
END$$;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'product_link_type') THEN
    CREATE TYPE "product_link_type" AS ENUM (
      'related',
      'upsell',
      'cross_sell',
      'accessory'
    );
  END IF;
END$$;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'product_status') THEN
    CREATE TYPE "product_status" AS ENUM (
      'draft',
      'active',
      'archived'
    );
  END IF;
END$$;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'product_type') THEN
    CREATE TYPE "product_type" AS ENUM (
      'simple',
      'variable'
    );
  END IF;
END$$;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'shipping_rate_calc') THEN
    CREATE TYPE "shipping_rate_calc" AS ENUM (
      'flat',
      'weight'
    );
  END IF;
END$$;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'shipping_rate_type') THEN
    CREATE TYPE "shipping_rate_type" AS ENUM (
      'flat',
      'weight',
      'price'
    );
  END IF;
END$$;
