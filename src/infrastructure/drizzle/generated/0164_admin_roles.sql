CREATE TYPE "public"."admin_role" AS ENUM('owner', 'viewer');--> statement-breakpoint
-- Existing admins keep the full access they have today, so nobody is locked
-- out on deploy; an owner then moves the others to viewer from the Team
-- page. Anyone added from here on starts as viewer (dashboard only).
ALTER TABLE "admin_users" ADD COLUMN "role" "admin_role" DEFAULT 'owner' NOT NULL;--> statement-breakpoint
ALTER TABLE "admin_users" ALTER COLUMN "role" SET DEFAULT 'viewer';
