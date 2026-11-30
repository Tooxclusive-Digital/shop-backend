CREATE TABLE "integration_auth_codes" (
	"id" uuid PRIMARY KEY NOT NULL,
	"code_hash" varchar(64) NOT NULL,
	"company_id" uuid NOT NULL,
	"client_id" varchar(40) NOT NULL,
	"redirect_uri" text NOT NULL,
	"user_id" uuid NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "integration_connections" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"client_id" varchar(40) NOT NULL,
	"key_hash" varchar(64) NOT NULL,
	"key_prefix" varchar(16) NOT NULL,
	"created_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_used_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"revoked_by_user_id" uuid
);
--> statement-breakpoint
CREATE TABLE "integration_idempotency_keys" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"client_id" varchar(40) NOT NULL,
	"key" varchar(100) NOT NULL,
	"request" varchar(200) NOT NULL,
	"status" integer NOT NULL,
	"body" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "external_id" varchar(100);--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "role_set_by_hand_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "integration_auth_codes" ADD CONSTRAINT "integration_auth_codes_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "integration_auth_codes" ADD CONSTRAINT "integration_auth_codes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "integration_connections" ADD CONSTRAINT "integration_connections_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "integration_connections" ADD CONSTRAINT "integration_connections_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "integration_connections" ADD CONSTRAINT "integration_connections_revoked_by_user_id_users_id_fk" FOREIGN KEY ("revoked_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "integration_idempotency_keys" ADD CONSTRAINT "integration_idempotency_keys_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_integration_auth_codes_code_hash" ON "integration_auth_codes" USING btree ("code_hash");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_integration_connections_key_hash" ON "integration_connections" USING btree ("key_hash");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_integration_connections_live" ON "integration_connections" USING btree ("company_id","client_id") WHERE "integration_connections"."revoked_at" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_integration_idempotency_key" ON "integration_idempotency_keys" USING btree ("company_id","client_id","key");--> statement-breakpoint
CREATE INDEX "idx_integration_idempotency_created_at" ON "integration_idempotency_keys" USING btree ("created_at");