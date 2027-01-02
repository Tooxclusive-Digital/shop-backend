CREATE TABLE "messaging_channels" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"store_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"external_account_id" text NOT NULL,
	"external_business_id" text,
	"username" text,
	"name" text,
	"picture_url" text,
	"token_enc" text,
	"token_expires_at" timestamp,
	"status" text DEFAULT 'connected' NOT NULL,
	"connected_by_user_id" uuid,
	"connected_at" timestamp DEFAULT now() NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "conversation_messages" ADD COLUMN "external_id" text;--> statement-breakpoint
ALTER TABLE "conversation_messages" ADD COLUMN "attachments" jsonb;--> statement-breakpoint
ALTER TABLE "conversation_messages" ADD COLUMN "delivery_status" text;--> statement-breakpoint
ALTER TABLE "conversation_messages" ADD COLUMN "delivery_error" text;--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN "channel_id" uuid;--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN "external_contact_id" text;--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN "contact_handle" text;--> statement-breakpoint
ALTER TABLE "messaging_channels" ADD CONSTRAINT "messaging_channels_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messaging_channels" ADD CONSTRAINT "messaging_channels_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messaging_channels" ADD CONSTRAINT "messaging_channels_connected_by_user_id_users_id_fk" FOREIGN KEY ("connected_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "messaging_channels_store_idx" ON "messaging_channels" USING btree ("company_id","store_id");--> statement-breakpoint
CREATE UNIQUE INDEX "messaging_channels_account_live_unique" ON "messaging_channels" USING btree ("kind","external_account_id") WHERE "messaging_channels"."status" <> 'disconnected';--> statement-breakpoint
CREATE UNIQUE INDEX "messaging_channels_store_live_unique" ON "messaging_channels" USING btree ("store_id","kind") WHERE "messaging_channels"."status" <> 'disconnected';--> statement-breakpoint
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_channel_id_messaging_channels_id_fk" FOREIGN KEY ("channel_id") REFERENCES "public"."messaging_channels"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "conversation_messages_external_unique" ON "conversation_messages" USING btree ("external_id","conversation_id");--> statement-breakpoint
CREATE UNIQUE INDEX "conversations_channel_contact_unique" ON "conversations" USING btree ("channel_id","external_contact_id");