CREATE TYPE "public"."admin_role" AS ENUM('owner', 'support', 'content');--> statement-breakpoint
-- Existing admins keep the full access they have today (owners narrow them
-- from the Team page); anyone added from here on starts at content only.
ALTER TABLE "admin_users" ADD COLUMN "role" "admin_role" DEFAULT 'owner' NOT NULL;--> statement-breakpoint
ALTER TABLE "admin_users" ALTER COLUMN "role" SET DEFAULT 'content';
