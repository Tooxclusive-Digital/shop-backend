CREATE TABLE "exchange_items" (
	"id" uuid PRIMARY KEY NOT NULL,
	"return_item_id" uuid NOT NULL,
	"variant_id" uuid NOT NULL,
	"quantity" integer NOT NULL,
	"exchange_order_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "originating_return_id" uuid;--> statement-breakpoint
ALTER TABLE "exchange_items" ADD CONSTRAINT "exchange_items_return_item_id_return_items_id_fk" FOREIGN KEY ("return_item_id") REFERENCES "public"."return_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "exchange_items_return_item_idx" ON "exchange_items" USING btree ("return_item_id");--> statement-breakpoint
CREATE INDEX "exchange_items_exchange_order_idx" ON "exchange_items" USING btree ("exchange_order_id");