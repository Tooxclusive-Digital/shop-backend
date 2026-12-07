ALTER TABLE "stores" ADD COLUMN "delivery_proof" varchar(16) DEFAULT 'tap' NOT NULL;--> statement-breakpoint
ALTER TABLE "order_deliveries" ADD COLUMN "rider_name" text;