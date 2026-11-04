CREATE TABLE "user_locations" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"location_id" uuid NOT NULL,
	"is_home" boolean DEFAULT false NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "current_location_id" uuid;--> statement-breakpoint
ALTER TABLE "user_locations" ADD CONSTRAINT "user_locations_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_locations" ADD CONSTRAINT "user_locations_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_locations" ADD CONSTRAINT "user_locations_location_id_inventory_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."inventory_locations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_user_locations_user_location" ON "user_locations" USING btree ("user_id","location_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_user_locations_home" ON "user_locations" USING btree ("user_id") WHERE "user_locations"."is_home";--> statement-breakpoint
CREATE INDEX "idx_user_locations_location_id" ON "user_locations" USING btree ("location_id");--> statement-breakpoint
CREATE INDEX "idx_user_locations_company_id" ON "user_locations" USING btree ("company_id");--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_current_location_id_inventory_locations_id_fk" FOREIGN KEY ("current_location_id") REFERENCES "public"."inventory_locations"("id") ON DELETE set null ON UPDATE no action;