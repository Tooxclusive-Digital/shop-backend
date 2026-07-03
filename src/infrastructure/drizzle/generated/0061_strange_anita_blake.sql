ALTER TABLE "carts" ADD COLUMN "abandoned_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "carts" ADD COLUMN "recovery_token" varchar(128);--> statement-breakpoint
ALTER TABLE "carts" ADD COLUMN "recovery_token_expires_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "carts" ADD COLUMN "recovery_sent_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "carts_abandoned_at_idx" ON "carts" USING btree ("company_id","abandoned_at");--> statement-breakpoint
CREATE UNIQUE INDEX "carts_recovery_token_uniq" ON "carts" USING btree ("recovery_token");