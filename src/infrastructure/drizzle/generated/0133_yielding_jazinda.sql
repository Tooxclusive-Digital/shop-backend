DROP INDEX "order_number_unique";--> statement-breakpoint
DROP INDEX "quote_requests_company_quote_number_unique";--> statement-breakpoint
CREATE UNIQUE INDEX "order_number_unique" ON "orders" USING btree ("company_id","store_id","order_number");--> statement-breakpoint
CREATE UNIQUE INDEX "quote_requests_company_quote_number_unique" ON "quote_requests" USING btree ("company_id","store_id","quote_number");