DROP INDEX "uq_service_categories_store_slug";--> statement-breakpoint
DROP INDEX "uq_services_store_slug";--> statement-breakpoint
CREATE UNIQUE INDEX "uq_service_categories_store_slug" ON "service_categories" USING btree ("store_id","slug") WHERE "service_categories"."deleted_at" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_services_store_slug" ON "services" USING btree ("store_id","slug") WHERE "services"."deleted_at" IS NULL;