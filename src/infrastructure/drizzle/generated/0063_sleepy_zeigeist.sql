CREATE TABLE "payment_links" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"store_id" uuid NOT NULL,
	"token" varchar(32) NOT NULL,
	"title" text NOT NULL,
	"description" text,
	"currency" varchar(8) NOT NULL,
	"amount_minor" bigint NOT NULL,
	"status" varchar(16) DEFAULT 'active' NOT NULL,
	"max_uses" integer,
	"used_count" integer DEFAULT 0 NOT NULL,
	"expires_at" timestamp with time zone,
	"created_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "payment_links" ADD CONSTRAINT "payment_links_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_links" ADD CONSTRAINT "payment_links_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "payment_links_token_uq" ON "payment_links" USING btree ("token");--> statement-breakpoint
CREATE INDEX "payment_links_company_idx" ON "payment_links" USING btree ("company_id");--> statement-breakpoint
CREATE INDEX "payment_links_store_idx" ON "payment_links" USING btree ("store_id");