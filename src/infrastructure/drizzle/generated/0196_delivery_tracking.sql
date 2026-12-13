CREATE TABLE "delivery_events" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"delivery_id" uuid NOT NULL,
	"step" varchar(24) NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"text" text,
	"place" text,
	"meta" jsonb,
	"source" varchar(16) NOT NULL,
	"source_ref" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "tracking_code" varchar(16);--> statement-breakpoint
ALTER TABLE "order_deliveries" ADD COLUMN "carried_by" varchar(16) DEFAULT 'rider' NOT NULL;--> statement-breakpoint
ALTER TABLE "order_deliveries" ADD COLUMN "courier" varchar(32);--> statement-breakpoint
ALTER TABLE "order_deliveries" ADD COLUMN "courier_name" text;--> statement-breakpoint
ALTER TABLE "order_deliveries" ADD COLUMN "courier_ref" text;--> statement-breakpoint
ALTER TABLE "delivery_events" ADD CONSTRAINT "delivery_events_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "delivery_events" ADD CONSTRAINT "delivery_events_delivery_id_order_deliveries_id_fk" FOREIGN KEY ("delivery_id") REFERENCES "public"."order_deliveries"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "delivery_events_delivery_at_idx" ON "delivery_events" USING btree ("delivery_id","at");--> statement-breakpoint
CREATE UNIQUE INDEX "delivery_events_source_ref_uq" ON "delivery_events" USING btree ("delivery_id","source","source_ref");--> statement-breakpoint
CREATE UNIQUE INDEX "orders_tracking_code_uq" ON "orders" USING btree ("tracking_code");