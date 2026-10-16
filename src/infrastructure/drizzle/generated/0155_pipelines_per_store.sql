-- Several pipelines per store (follow-ups stage 1c).
--
-- Each store's pipeline_settings row becomes its first pipeline, keeping
-- its id, named "Sales"; its stages and deals move into it; then
-- pipeline_settings goes. New columns are added nullable, filled, then
-- made required, so this runs on a database that already has deals.

CREATE TABLE "pipelines" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"store_id" uuid NOT NULL,
	"name" varchar(60) NOT NULL,
	"template_key" varchar(40) NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pipelines_store_id_uq" UNIQUE("store_id","id")
);
--> statement-breakpoint
ALTER TABLE "pipelines" ADD CONSTRAINT "pipelines_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pipelines" ADD CONSTRAINT "pipelines_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "pipelines_store_position_idx" ON "pipelines" USING btree ("store_id","position");--> statement-breakpoint
CREATE UNIQUE INDEX "pipelines_store_name_uq" ON "pipelines" USING btree ("store_id",lower("name")) WHERE "pipelines"."archived_at" IS NULL;--> statement-breakpoint
INSERT INTO "pipelines" ("id", "company_id", "store_id", "name", "template_key", "position", "created_at", "updated_at")
SELECT "id", "company_id", "store_id", 'Sales', "template_key", 0, "created_at", "updated_at"
FROM "pipeline_settings";--> statement-breakpoint
ALTER TABLE "pipeline_stages" ADD COLUMN "pipeline_id" uuid;--> statement-breakpoint
UPDATE "pipeline_stages" AS s
SET "pipeline_id" = p."id"
FROM "pipelines" AS p
WHERE p."store_id" = s."store_id";--> statement-breakpoint
ALTER TABLE "pipeline_stages" ALTER COLUMN "pipeline_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "pipeline_stages" ADD COLUMN "archived_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "pipeline_stages" ADD CONSTRAINT "pipeline_stages_archived_by_user_id_users_id_fk" FOREIGN KEY ("archived_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pipeline_stages" ADD CONSTRAINT "pipeline_stages_store_pipeline_fk" FOREIGN KEY ("store_id","pipeline_id") REFERENCES "public"."pipelines"("store_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pipeline_stages" ADD CONSTRAINT "pipeline_stages_pipeline_id_uq" UNIQUE("pipeline_id","id");--> statement-breakpoint
DROP INDEX "pipeline_stages_store_position_idx";--> statement-breakpoint
CREATE INDEX "pipeline_stages_pipeline_position_idx" ON "pipeline_stages" USING btree ("pipeline_id","position");--> statement-breakpoint
ALTER TABLE "deals" ADD COLUMN "pipeline_id" uuid;--> statement-breakpoint
UPDATE "deals" AS d
SET "pipeline_id" = s."pipeline_id"
FROM "pipeline_stages" AS s
WHERE s."id" = d."stage_id";--> statement-breakpoint
ALTER TABLE "deals" ALTER COLUMN "pipeline_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "deals" ADD CONSTRAINT "deals_pipeline_stage_fk" FOREIGN KEY ("pipeline_id","stage_id") REFERENCES "public"."pipeline_stages"("pipeline_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "deals_pipeline_idx" ON "deals" USING btree ("pipeline_id") WHERE "deals"."archived_at" IS NULL;--> statement-breakpoint
DROP TABLE "pipeline_settings" CASCADE;
