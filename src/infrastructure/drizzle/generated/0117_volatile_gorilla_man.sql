CREATE TABLE "support_access_grants" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"merchant_user_id" uuid NOT NULL,
	"requested_by_admin_user_id" uuid NOT NULL,
	"reason" text NOT NULL,
	"token_hash" text NOT NULL,
	"consent_expires_at" timestamp NOT NULL,
	"consented_at" timestamp,
	"session_expires_at" timestamp,
	"denied_at" timestamp,
	"revoked_at" timestamp,
	"last_resumed_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "support_access_grants" ADD CONSTRAINT "support_access_grants_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "support_access_grants" ADD CONSTRAINT "support_access_grants_merchant_user_id_users_id_fk" FOREIGN KEY ("merchant_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "support_access_grants" ADD CONSTRAINT "support_access_grants_requested_by_admin_user_id_admin_users_id_fk" FOREIGN KEY ("requested_by_admin_user_id") REFERENCES "public"."admin_users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_support_access_grants_token_hash" ON "support_access_grants" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "idx_support_access_grants_company" ON "support_access_grants" USING btree ("company_id","created_at");--> statement-breakpoint
CREATE INDEX "idx_support_access_grants_merchant" ON "support_access_grants" USING btree ("merchant_user_id");