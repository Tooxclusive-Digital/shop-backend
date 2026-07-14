ALTER TABLE "email_sender_config" DROP CONSTRAINT "email_sender_config_company_id_unique";--> statement-breakpoint
ALTER TABLE "email_sender_config" ADD COLUMN "store_id" uuid;--> statement-breakpoint
ALTER TABLE "email_sender_config" ADD CONSTRAINT "email_sender_config_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "email_sender_config_store_idx" ON "email_sender_config" USING btree ("store_id");--> statement-breakpoint
ALTER TABLE "email_sender_config" ADD CONSTRAINT "email_sender_config_store_unique" UNIQUE("store_id");