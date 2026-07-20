CREATE TABLE "nudges" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"store_id" uuid NOT NULL,
	"type" varchar(40) NOT NULL,
	"severity" varchar(16) DEFAULT 'info' NOT NULL,
	"title" text NOT NULL,
	"body" text NOT NULL,
	"data" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"period_key" varchar(20) NOT NULL,
	"dismissed_at" timestamp with time zone,
	"expires_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "nudges" ADD CONSTRAINT "nudges_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "nudges" ADD CONSTRAINT "nudges_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "nudges_company_store_idx" ON "nudges" USING btree ("company_id","store_id");--> statement-breakpoint
CREATE INDEX "nudges_company_dismissed_idx" ON "nudges" USING btree ("company_id","dismissed_at");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_nudges_company_store_type_period" ON "nudges" USING btree ("company_id","store_id","type","period_key");