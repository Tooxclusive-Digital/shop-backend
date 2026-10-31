ALTER TABLE "orders" ALTER COLUMN "delivery_method_type" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "orders" ALTER COLUMN "delivery_method_type" DROP NOT NULL;