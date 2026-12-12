CREATE TABLE "review_requests" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"store_id" uuid,
	"order_id" uuid,
	"appointment_id" uuid,
	"customer_id" uuid,
	"name" text,
	"email" text,
	"token" varchar(64) NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"emailed_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "review_requests_subject_chk" CHECK ("review_requests"."order_id" IS NOT NULL OR "review_requests"."appointment_id" IS NOT NULL)
);
--> statement-breakpoint
ALTER TABLE "product_reviews" ALTER COLUMN "product_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "product_reviews" ADD COLUMN "service_id" uuid;--> statement-breakpoint
ALTER TABLE "product_reviews" ADD COLUMN "verified" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "product_reviews" ADD COLUMN "order_id" uuid;--> statement-breakpoint
ALTER TABLE "product_reviews" ADD COLUMN "appointment_id" uuid;--> statement-breakpoint
ALTER TABLE "review_requests" ADD CONSTRAINT "review_requests_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_requests" ADD CONSTRAINT "review_requests_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_requests" ADD CONSTRAINT "review_requests_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_requests" ADD CONSTRAINT "review_requests_appointment_id_appointments_id_fk" FOREIGN KEY ("appointment_id") REFERENCES "public"."appointments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "review_requests_token_uq" ON "review_requests" USING btree ("token");--> statement-breakpoint
CREATE UNIQUE INDEX "review_requests_order_uq" ON "review_requests" USING btree ("order_id") WHERE "review_requests"."order_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "review_requests_appointment_uq" ON "review_requests" USING btree ("appointment_id") WHERE "review_requests"."appointment_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "review_requests_company_idx" ON "review_requests" USING btree ("company_id","created_at");--> statement-breakpoint
ALTER TABLE "product_reviews" ADD CONSTRAINT "product_reviews_service_id_services_id_fk" FOREIGN KEY ("service_id") REFERENCES "public"."services"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_reviews" ADD CONSTRAINT "product_reviews_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_reviews" ADD CONSTRAINT "product_reviews_appointment_id_appointments_id_fk" FOREIGN KEY ("appointment_id") REFERENCES "public"."appointments"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "product_reviews_service_idx" ON "product_reviews" USING btree ("service_id");--> statement-breakpoint
CREATE UNIQUE INDEX "product_reviews_order_product_uq" ON "product_reviews" USING btree ("order_id","product_id") WHERE "product_reviews"."order_id" IS NOT NULL AND "product_reviews"."deleted_at" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "product_reviews_appointment_uq" ON "product_reviews" USING btree ("appointment_id") WHERE "product_reviews"."appointment_id" IS NOT NULL AND "product_reviews"."deleted_at" IS NULL;--> statement-breakpoint
ALTER TABLE "product_reviews" ADD CONSTRAINT "product_reviews_subject_chk" CHECK ("product_reviews"."product_id" IS NOT NULL OR "product_reviews"."service_id" IS NOT NULL);--> statement-breakpoint
-- Reviews became a plugin (off by default). Stores already collecting
-- reviews keep them on their site: turn it on for every company with one.
-- The id is a UUIDv7 built from the clock, like defaultId().
INSERT INTO "company_settings" ("id", "company_id", "key", "value", "created_at", "updated_at")
SELECT
  encode(set_bit(set_bit(overlay(uuid_send(gen_random_uuid()) PLACING substring(int8send(floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint) FROM 3) FROM 1 FOR 6), 52, 1), 53, 1), 'hex')::uuid,
  r."company_id", 'plugins.reviews', 'true'::jsonb, now(), now()
FROM (SELECT DISTINCT "company_id" FROM "product_reviews" WHERE "deleted_at" IS NULL) AS r
ON CONFLICT ("company_id", "key") DO NOTHING;
