ALTER TABLE "service_addons" ADD COLUMN "requires_text" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "service_addons" ADD COLUMN "text_label" text;