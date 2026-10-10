CREATE TABLE "store_notification_recipients" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"store_id" uuid NOT NULL,
	"user_id" uuid,
	"email" varchar(255),
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "user_notification_preferences" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"category" varchar(32) NOT NULL,
	"email" boolean DEFAULT true NOT NULL,
	"push" boolean DEFAULT true NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "store_notification_recipients" ADD CONSTRAINT "store_notification_recipients_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "store_notification_recipients" ADD CONSTRAINT "store_notification_recipients_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "store_notification_recipients" ADD CONSTRAINT "store_notification_recipients_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_notification_preferences" ADD CONSTRAINT "user_notification_preferences_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_notification_preferences" ADD CONSTRAINT "user_notification_preferences_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_store_notification_recipients_store_user" ON "store_notification_recipients" USING btree ("store_id","user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_store_notification_recipients_store_email" ON "store_notification_recipients" USING btree ("store_id","email");--> statement-breakpoint
CREATE INDEX "idx_store_notification_recipients_store" ON "store_notification_recipients" USING btree ("store_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_user_notification_preferences_user_category" ON "user_notification_preferences" USING btree ("user_id","category");--> statement-breakpoint
CREATE INDEX "idx_user_notification_preferences_company" ON "user_notification_preferences" USING btree ("company_id");