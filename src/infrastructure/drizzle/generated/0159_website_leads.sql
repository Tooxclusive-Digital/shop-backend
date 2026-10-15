ALTER TABLE "contact_messages" ADD COLUMN "deal_id" uuid;--> statement-breakpoint
ALTER TABLE "pipelines" ADD COLUMN "website_leads" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "pipelines" ADD COLUMN "lead_owner_user_id" uuid;--> statement-breakpoint
ALTER TABLE "contact_messages" ADD CONSTRAINT "contact_messages_deal_id_deals_id_fk" FOREIGN KEY ("deal_id") REFERENCES "public"."deals"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pipelines" ADD CONSTRAINT "pipelines_lead_owner_user_id_users_id_fk" FOREIGN KEY ("lead_owner_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
-- Website leads on by default: each store's first live pipeline takes them.
UPDATE "pipelines" AS p SET "website_leads" = true
WHERE p."archived_at" IS NULL
  AND p."id" = (
    SELECT q."id" FROM "pipelines" AS q
    WHERE q."store_id" = p."store_id" AND q."archived_at" IS NULL
    ORDER BY q."position", q."created_at"
    LIMIT 1
  );--> statement-breakpoint
CREATE UNIQUE INDEX "pipelines_store_website_leads_uq" ON "pipelines" USING btree ("store_id") WHERE "pipelines"."website_leads" AND "pipelines"."archived_at" IS NULL;