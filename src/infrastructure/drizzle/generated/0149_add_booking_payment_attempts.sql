CREATE TABLE "booking_payment_attempts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"store_id" uuid NOT NULL,
	"appointment_id" uuid NOT NULL,
	"provider" varchar(16) NOT NULL,
	"reference" varchar(64) NOT NULL,
	"access_code" text,
	"kind" varchar(16) NOT NULL,
	"amount_minor" bigint NOT NULL,
	"currency" varchar(8) NOT NULL,
	"store_amount_minor" bigint,
	"store_currency" varchar(8),
	"fx_rate" numeric(24, 12),
	"status" varchar(16) DEFAULT 'open' NOT NULL,
	"order_id" uuid,
	"paid_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "booking_payment_attempts" ADD CONSTRAINT "booking_payment_attempts_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking_payment_attempts" ADD CONSTRAINT "booking_payment_attempts_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking_payment_attempts" ADD CONSTRAINT "booking_payment_attempts_appointment_id_appointments_id_fk" FOREIGN KEY ("appointment_id") REFERENCES "public"."appointments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking_payment_attempts" ADD CONSTRAINT "booking_payment_attempts_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "booking_payment_attempts_provider_ref_uq" ON "booking_payment_attempts" USING btree ("provider","reference");--> statement-breakpoint
CREATE INDEX "booking_payment_attempts_appointment_idx" ON "booking_payment_attempts" USING btree ("appointment_id");--> statement-breakpoint
CREATE INDEX "booking_payment_attempts_status_created_idx" ON "booking_payment_attempts" USING btree ("status","created_at");