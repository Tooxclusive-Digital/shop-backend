CREATE TABLE "agent_settings" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"store_id" uuid NOT NULL,
	"name" text DEFAULT 'Temi' NOT NULL,
	"persona" text NOT NULL,
	"avatar_url" text,
	"tone" text DEFAULT 'warm' NOT NULL,
	"voice" text DEFAULT '' NOT NULL,
	"greeting" text,
	"owner_reference" text DEFAULT 'the team' NOT NULL,
	"knowledge" text DEFAULT '' NOT NULL,
	"channels" text[] DEFAULT '{"web"}' NOT NULL,
	"selling" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"daily_credit_limit" integer,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "agent_logs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"store_id" uuid NOT NULL,
	"conversation_id" uuid NOT NULL,
	"channel" text DEFAULT 'try' NOT NULL,
	"user_id" uuid,
	"customer_id" uuid,
	"customer_message" text NOT NULL,
	"agent_reply" text NOT NULL,
	"tool_calls" jsonb,
	"handover_reason" text,
	"model" text NOT NULL,
	"latency_ms" integer,
	"rating" text,
	"rated_by" uuid,
	"rated_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "agent_settings" ADD CONSTRAINT "agent_settings_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_settings" ADD CONSTRAINT "agent_settings_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_logs" ADD CONSTRAINT "agent_logs_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_logs" ADD CONSTRAINT "agent_logs_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_logs" ADD CONSTRAINT "agent_logs_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_logs" ADD CONSTRAINT "agent_logs_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "agent_settings_store_unique" ON "agent_settings" USING btree ("store_id");--> statement-breakpoint
CREATE INDEX "agent_logs_store_created_idx" ON "agent_logs" USING btree ("company_id","store_id","created_at");--> statement-breakpoint
CREATE INDEX "agent_logs_conversation_idx" ON "agent_logs" USING btree ("conversation_id","created_at");