CREATE INDEX "customers_company_created_idx" ON "customers" USING btree ("company_id","created_at");--> statement-breakpoint
CREATE INDEX "orders_company_paid_idx" ON "orders" USING btree ("company_id","paid_at");--> statement-breakpoint
CREATE INDEX "orders_company_store_paid_idx" ON "orders" USING btree ("company_id","store_id","paid_at");--> statement-breakpoint
CREATE INDEX "payments_company_created_idx" ON "payments" USING btree ("company_id","created_at");