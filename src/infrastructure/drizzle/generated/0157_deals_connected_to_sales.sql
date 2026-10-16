CREATE TABLE "deal_events_processed" (
	"deal_id" uuid NOT NULL,
	"event_type" varchar(40) NOT NULL,
	"source_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "deal_events_processed_deal_id_event_type_source_id_pk" PRIMARY KEY("deal_id","event_type","source_id")
);
--> statement-breakpoint
ALTER TABLE "quote_requests" ADD COLUMN "deal_id" uuid;--> statement-breakpoint
ALTER TABLE "deal_events_processed" ADD CONSTRAINT "deal_events_processed_deal_id_deals_id_fk" FOREIGN KEY ("deal_id") REFERENCES "public"."deals"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quote_requests" ADD CONSTRAINT "quote_requests_deal_id_deals_id_fk" FOREIGN KEY ("deal_id") REFERENCES "public"."deals"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_quote_requests_deal" ON "quote_requests" USING btree ("deal_id");