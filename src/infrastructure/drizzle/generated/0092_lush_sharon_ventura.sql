ALTER TABLE "appointments" ADD COLUMN "checkout_id" uuid;--> statement-breakpoint
ALTER TABLE "appointments" ADD COLUMN "order_id" uuid;--> statement-breakpoint
ALTER TABLE "appointments" ADD COLUMN "hold_expires_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "checkout_items" ADD COLUMN "item_type" varchar(16) DEFAULT 'product' NOT NULL;--> statement-breakpoint
ALTER TABLE "checkout_items" ADD COLUMN "service_id" uuid;--> statement-breakpoint
ALTER TABLE "checkout_items" ADD COLUMN "appointment_id" uuid;--> statement-breakpoint
ALTER TABLE "order_items" ADD COLUMN "item_type" varchar(16) DEFAULT 'product' NOT NULL;--> statement-breakpoint
ALTER TABLE "order_items" ADD COLUMN "service_id" uuid;--> statement-breakpoint
ALTER TABLE "order_items" ADD COLUMN "appointment_id" uuid;--> statement-breakpoint
CREATE INDEX "idx_appointments_hold_expires" ON "appointments" USING btree ("hold_expires_at");--> statement-breakpoint
CREATE INDEX "order_items_company_appointment_idx" ON "order_items" USING btree ("company_id","appointment_id");