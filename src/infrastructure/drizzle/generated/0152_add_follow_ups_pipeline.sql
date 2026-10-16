CREATE TYPE "public"."deal_activity_type" AS ENUM('created', 'note', 'call', 'whatsapp', 'instagram', 'email', 'visit', 'stage_change', 'field_change', 'follow_up');--> statement-breakpoint
CREATE TYPE "public"."deal_lost_reason" AS ENUM('price', 'competitor', 'no_budget', 'no_response', 'bought_elsewhere', 'deadline', 'cancelled', 'other');--> statement-breakpoint
CREATE TYPE "public"."deal_on_hold_reason" AS ENUM('price', 'approval', 'sample', 'not_ready', 'has_stock', 'other');--> statement-breakpoint
CREATE TYPE "public"."deal_source" AS ENUM('website', 'instagram', 'whatsapp', 'referral', 'exhibition', 'returning', 'walk_in', 'other');--> statement-breakpoint
CREATE TYPE "public"."pipeline_stage_trigger" AS ENUM('quote_sent', 'quote_converted', 'deposit_paid', 'invoice_paid');--> statement-breakpoint
CREATE TYPE "public"."pipeline_stage_type" AS ENUM('open', 'on_hold', 'won', 'lost');--> statement-breakpoint
CREATE TABLE "deal_activities" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"deal_id" uuid NOT NULL,
	"type" "deal_activity_type" NOT NULL,
	"body" text,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	"due_at" timestamp with time zone,
	"done_at" timestamp with time zone,
	"cancelled_at" timestamp with time zone,
	"assigned_to_user_id" uuid,
	"created_by_user_id" uuid,
	"attachments" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"meta" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "deals" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"store_id" uuid NOT NULL,
	"customer_id" uuid NOT NULL,
	"stage_id" uuid NOT NULL,
	"title" varchar(160) NOT NULL,
	"product_interest" text,
	"value_minor" bigint DEFAULT 0 NOT NULL,
	"currency" varchar(3) NOT NULL,
	"owner_user_id" uuid,
	"source" "deal_source" DEFAULT 'other' NOT NULL,
	"needed_by" date,
	"next_follow_up_at" timestamp with time zone,
	"stage_entered_at" timestamp with time zone DEFAULT now() NOT NULL,
	"on_hold_reason" "deal_on_hold_reason",
	"lost_reason" "deal_lost_reason",
	"lost_note" text,
	"won_at" timestamp with time zone,
	"lost_at" timestamp with time zone,
	"archived_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	"created_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "pipeline_settings" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"store_id" uuid NOT NULL,
	"template_key" varchar(40) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "pipeline_stages" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"store_id" uuid NOT NULL,
	"name" varchar(60) NOT NULL,
	"position" integer NOT NULL,
	"type" "pipeline_stage_type" NOT NULL,
	"trigger" "pipeline_stage_trigger",
	"follow_up_days" integer,
	"follow_up_on_needed_by" boolean DEFAULT false NOT NULL,
	"win_probability" integer DEFAULT 0 NOT NULL,
	"after_won_follow_ups" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pipeline_stages_store_id_uq" UNIQUE("store_id","id")
);
--> statement-breakpoint
ALTER TABLE "deal_activities" ADD CONSTRAINT "deal_activities_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deal_activities" ADD CONSTRAINT "deal_activities_deal_id_deals_id_fk" FOREIGN KEY ("deal_id") REFERENCES "public"."deals"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deal_activities" ADD CONSTRAINT "deal_activities_assigned_to_user_id_users_id_fk" FOREIGN KEY ("assigned_to_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deal_activities" ADD CONSTRAINT "deal_activities_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deals" ADD CONSTRAINT "deals_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deals" ADD CONSTRAINT "deals_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deals" ADD CONSTRAINT "deals_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deals" ADD CONSTRAINT "deals_owner_user_id_users_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deals" ADD CONSTRAINT "deals_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deals" ADD CONSTRAINT "deals_store_stage_fk" FOREIGN KEY ("store_id","stage_id") REFERENCES "public"."pipeline_stages"("store_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pipeline_settings" ADD CONSTRAINT "pipeline_settings_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pipeline_settings" ADD CONSTRAINT "pipeline_settings_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pipeline_stages" ADD CONSTRAINT "pipeline_stages_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pipeline_stages" ADD CONSTRAINT "pipeline_stages_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "deal_activities_deal_occurred_idx" ON "deal_activities" USING btree ("deal_id","occurred_at");--> statement-breakpoint
CREATE INDEX "deal_activities_open_follow_ups_idx" ON "deal_activities" USING btree ("assigned_to_user_id","due_at") WHERE "deal_activities"."type" = 'follow_up' AND "deal_activities"."done_at" IS NULL AND "deal_activities"."cancelled_at" IS NULL;--> statement-breakpoint
CREATE INDEX "deals_store_stage_idx" ON "deals" USING btree ("store_id","stage_id") WHERE "deals"."archived_at" IS NULL;--> statement-breakpoint
CREATE INDEX "deals_owner_follow_up_idx" ON "deals" USING btree ("company_id","owner_user_id","next_follow_up_at");--> statement-breakpoint
CREATE INDEX "deals_customer_idx" ON "deals" USING btree ("customer_id");--> statement-breakpoint
CREATE UNIQUE INDEX "pipeline_settings_store_uq" ON "pipeline_settings" USING btree ("store_id");--> statement-breakpoint
CREATE INDEX "pipeline_stages_store_position_idx" ON "pipeline_stages" USING btree ("store_id","position");